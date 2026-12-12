import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { capacityDelay } from './vertex-retry.mjs';
import { loadBank, parseCaseMarkdown, markingSchedule } from './core.mjs';

const CASES_DIR = process.env.CASES_DIR || '/cases';
const DATA_DIR = process.env.DATA_DIR || '/data';
const CONN_DIR = path.join(DATA_DIR, 'connection');
const STATE_PATH = path.join(DATA_DIR, 'case-upgrade-state.json');
const LOG_PATH = path.join(DATA_DIR, 'case-upgrade.log');
const MODEL = 'gemini-3.1-pro-preview';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const argVal = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const DRY_RUN = flag('--dry-run');
const FORCE = flag('--force');
const LIMIT = Number(argVal('--limit', '0')) || 0;
const CONCURRENCY = Math.max(1, Math.min(4, Number(argVal('--concurrency', '1')) || 1));
const RETRY_FAILED = flag('--retry-failed');
const ONLY_PATTERN = argVal('--only', '');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
  } catch {}
}

function loadVertexServiceAccountOnly() {
  const keyPath = path.join(CONN_DIR, '.studio-key');
  const encPath = path.join(CONN_DIR, 'api-keys.enc');
  if (!fs.existsSync(keyPath) || !fs.existsSync(encPath)) {
    throw Error(`Missing encrypted credentials in ${CONN_DIR}`);
  }
  const key = fs.readFileSync(keyPath);
  if (key.length !== 32) throw Error('Invalid .studio-key length.');
  const raw = fs.readFileSync(encPath);
  if (raw.length < 29) throw Error('Corrupt keys.enc.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  const stored = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  let sa = stored?.vertexServiceAccount;
  if (!sa) throw Error('No vertexServiceAccount saved in keys.enc (refusing to use any API key).');
  if (typeof sa === 'string') sa = JSON.parse(sa);
  if (sa.type && sa.type !== 'service_account') throw Error('Expected GCP service_account JSON.');
  const project_id = String(sa.project_id || '').trim();
  const client_email = String(sa.client_email || '').trim();
  const private_key = String(sa.private_key || '').replace(/\\n/g, '\n').trim();
  const token_uri = String(sa.token_uri || 'https://oauth2.googleapis.com/token').trim();
  if (!project_id || !client_email || !private_key.includes('PRIVATE KEY')) {
    throw Error('Incomplete GCP service account fields.');
  }
  return { project_id, client_email, private_key, token_uri };
}

let tokenCache = null;
async function getVertexToken(sa, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && tokenCache && tokenCache.email === sa.client_email && tokenCache.expiresAt - now > 300000) {
    return tokenCache.token;
  }
  const b64u = b => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const iat = Math.floor(now / 1000);
  const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: sa.token_uri,
    iat,
    exp: iat + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const assertion = `${header}.${claim}.${b64u(signer.sign(sa.private_key))}`;
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw Error(`GCP OAuth failed (${res.status}): ${json.error_description || json.error || 'unknown'}`);
  }
  tokenCache = { token: json.access_token, email: sa.client_email, expiresAt: now + Math.max(600, Number(json.expires_in || 3600)) * 1000 };
  return tokenCache.token;
}

async function callVertexPro(sa, systemInstruction, userPrompt) {
  const url = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/locations/global/publishers/google/models/${encodeURIComponent(MODEL)}:generateContent`;
  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 16384,
      thinkingConfig: { thinkingLevel: 'LOW' },
    },
  };
  for (let attempt = 1; attempt <= 6; attempt++) {
    const token = await getVertexToken(sa);
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120000),
      });
    } catch (e) {
      if (attempt === 6) throw e;
      const waitMs = Math.min(90000, 4000 * attempt * attempt);
      log(`Retry ${attempt}/5 (network ${e.message}) sleeping ${Math.round(waitMs / 1000)}s`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }
    if (res.status === 401 && attempt < 6) {
      await getVertexToken(sa, true);
      continue;
    }
    if (res.status === 400 && payload.generationConfig.thinkingConfig) {
      const errTxt = await res.text().catch(() => '');
      if (/thinking/i.test(errTxt)) {
        delete payload.generationConfig.thinkingConfig;
        continue;
      }
      throw Error(`Vertex Pro HTTP 400: ${errTxt.slice(0, 260)}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const errTxt = await res.text().catch(() => '');
      const waitMs = [429,503].includes(res.status)
        ? capacityDelay(res.status,errTxt,res.headers.get('retry-after'),attempt-1)
        : Math.min(90000,5000*attempt*attempt+Math.floor(Math.random()*2000));
      if(waitMs===null)throw Error('Vertex capacity unavailable. Deferring until a later run.');
      log(`Retry ${attempt}/5 (${res.status}) sleeping ${Math.round(waitMs / 1000)}s: ${errTxt.slice(0, 120)}`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw Error(`Vertex Pro HTTP ${res.status}: ${errTxt.slice(0, 260)}`);
    }
    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('')
      || parts.filter(p => typeof p.text === 'string').map(p => p.text).join('');
    if (!text.trim()) throw Error(`Empty Vertex response (${json?.candidates?.[0]?.finishReason || 'unknown'})`);
    return text;
  }
  throw Error('Exhausted retries');
}

function unwrapMarkdown(raw) {
  let s = String(raw || '').replace(/\r\n/g, '\n').trim();
  const m = s.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (m) s = m[1].trim();
  return s + '\n';
}

function extractImageList(sectionText) {
  const out = [];
  for (const m of String(sectionText || '').matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    out.push({ alt: m[1].trim(), raw: m[2].trim(), base: path.basename(m[2].trim()) });
  }
  return out;
}

function expectedModality(origParsed, rawHeader) {
  if (origParsed.playable) return origParsed.modality;
  if (/\*\*Consultation:\*\*\s*Video/i.test(rawHeader)) return 'video';
  if (/\*\*Consultation:\*\*\s*(?:Telephone|Phone)/i.test(rawHeader)) return 'telephone';
  return origParsed.video ? 'video' : 'telephone';
}

const SYSTEM_PROMPT = `You are a Senior UK MRCGP SCA Examiner, Clinical Record Editor (EMIS/SystmOne), and RCGP Role-Player Director.
Your job is to upgrade an existing MRCGP SCA case Markdown file so that:
1. Section 1 (Visible Doctor's Notes / Candidate Instructions) looks like an ultra-clean, authentic, scannable UK GP clinical record.
2. Section 2 (Role Player / Actor Instructions) performs like a genuine RCGP SCA exam role-player (natural spoken UK English, strict withholding rules so info is only volunteered if asked, clear ICE & reactive conditions, never textbook/AI prose).
3. Section 3 (Examiner Marking Schedule) and Section 4 (Key Learning Points) are crisp, structured, clinically accurate to UK practice (NICE/CKS/BNF), and parse cleanly.

NON-NEGOTIABLE RULES:
1. STRICT FACTUAL PRESERVATION: NEVER invent new blood results, vitals, medications, doses, past history, dates, symptoms, or clinical findings that are not in the source case. Keep every true clinical number, result, drug, allergy, and fact faithful to the source.
2. PHOTO & SCRAPE JUNK CLEANUP (Section 1):
   - Remove irrelevant portrait/scrape text (e.g. "Portrait: The photograph shows ...", Wikimedia picture credits/licenses, HTML/copy-paste debris, stray quotes, repeated "None / None", empty placeholders, duplicated headings like "### Medical History" right above "### Past Medical History").
   - If an image path in images/... IS supplied in the source (listed in SUPPLIED IMAGES), keep the EXACT ![...](images/...) tag intact on its own dedicated line (NEVER two image tags on the same line, NEVER rename/alter filenames). Give it a clean clinical alt caption (no credit/relative fluff).
   - If the source text claims a photo is attached ("see attached", "attached a photo", "sent a picture", "uploaded to record") when SUPPLIED SECTION 1 IMAGES is EMPTY, NEVER claim a photo is uploaded/attached or viewable in this record — remove the broken attachment pointer or state clearly that no clinical photograph is attached to this brief (clinical findings may be noted in text if described by a clinician, e.g. HCA note, without claiming a photo is attached).
3. SECTION 1 CONFIDENTIALITY & EMIS FORMATTING:
   - Top header MUST keep:
     # MRCGP SCA Case: <Title>
     > **Patient:** <Name>, age <Age>
     > **Consultation:** <Telephone or Video>
     (plus any Case Number / Source Platform / Source Edition metadata from source)
   - Inside ## 1. Candidate Instructions & Patient Medical Record:
     - Put **Name:**, **Age:**, **Gender:** (and **Speaking with:** if proxy/parent/carer/colleague) at the top.
     - MUST put ### Past Medical History and ### Medication History (including NKDA/allergies) ABOVE ### Medical Notes & Reason for Consultation! (Our engine exposes lines above "### Medical Notes & Reason for Consultation" to the patient as their own known record, and keeps everything from "### Medical Notes & Reason for Consultation" onward private to the GP.)
     - Under ### Medical Notes & Reason for Consultation, format Reason for Consultation, Prior GP Entries, Examination Findings, and ### Investigation Results (or ### Patient Submissions for images) cleanly using concise bullet lists (- ...) and Markdown pipe tables (| Test | Result | Reference Range | with | --- | --- | --- | separator) for multi-item bloods/observations.
     - Keep Section 1 scannable within 3 minutes and free of diagnosis spoilers or examiner hints.
4. SECTION 2 REALISTIC RCGP SCA ROLE-PLAY:
   - Inside ## 2. Role Player / Actor Instructions, ALWAYS include these exact headings in order:
     - ### Role Summary (explicitly naming whether it is a telephone consultation or video consultation, the caller's name/age/gender/relationship if proxy, character demeanor, and communication style)
     - ### Opening Sentence (1–2 natural spoken UK English sentences in quotes — NEVER spoil hidden agenda or textbook medical terms; patient states their presenting problem/request naturally)
     - ### Open History (short, realistic points volunteered early in response to open GP questions — 1–2 points per conversational turn, lay phrasing)
     - ### History if Asked (clinical positives/negatives, red flags, lifestyle/drug details, social context — EXPLICITLY withheld unless the doctor asks!)
     - Ideas
     - Concerns
     - Expectations
     - How to React: (realistic RCGP SCA reactive triggers: what makes you warm up/open up vs become guarded, frustrated, hesitant, or challenge the plan — e.g. demanding immediate reassurance, hesitating over side effects/driving/hospital transfer, checking practical UK logistics — until properly addressed)
   - Note: "Ideas", "Concerns", "Expectations", and "How to React:" MUST be exact standalone lines (plain text heading, NOT ### or **bold**, because the app parser looks for ^Ideas$, ^Concerns$, ^Expectations$, ^How to React:$!).
5. SECTION 3 EXAMINER MARKING SCHEDULE:
   - Inside ## 3. Examiner Marking Schedule, ALWAYS include these exact headings:
     - ### Domain 1: Data Gathering & Diagnosis
     - ### Domain 2: Clinical Management & Medical Complexity
     - ### Domain 3: Relating to Others
     - ### Negative Pitfalls & Safety Alerts
   - Format EVERY criterion line as:
     > **[POSITIVE CRITERION]** ✓ <clear specific criterion>
   - Format EVERY pitfall line as:
     > **[NEGATIVE PITFALL]** ✗ <clear specific failure/safety error>
   - Separate each blockquote item with a blank line. Include >=3 case-specific criteria in EACH of Domains 1, 2, and 3 (do NOT write generic placeholder Domain 3 bullets — tailor them to this specific patient/dilemma!).
6. SECTION 4 & 5:
   - Include ## 4. Key Learning Points & Guidelines with crisp UK NICE/CKS/BNF bullet points grounded in the case.
   - If SUPPLIED SECTION 5 IMAGES is non-empty (or source has ## 5. References), keep ## 5. References and preserve every exact Section 5 image tag verbatim.
7. Output ONLY the complete upgraded Markdown document (no preamble, no code fences, no commentary).`;

function validateUpgraded(file, origParsed, origRaw, upgradedMd) {
  const errors = [];
  let newParsed;
  try {
    newParsed = parseCaseMarkdown(upgradedMd, file, origParsed.number, origParsed.custom);
  } catch (e) {
    return { ok: false, errors: [`parseCaseMarkdown failed: ${e.message}`] };
  }

  const targetMod = expectedModality(origParsed, origRaw.split(/^## [1-5]\./m)[0] || '');
  if (!newParsed.playable) errors.push(`Case became unplayable (modality=${newParsed.modality})`);
  if (newParsed.modality !== targetMod) errors.push(`Modality drifted from ${targetMod} to ${newParsed.modality}`);
  if (origParsed.playable && newParsed.gender !== origParsed.gender) {
    errors.push(`Caller gender drifted from ${origParsed.gender} to ${newParsed.gender}`);
  }

  // Image preservation
  const origSec1Imgs = (origParsed.briefImages || []).map(x => x.file).sort();
  const newSec1Imgs = (newParsed.briefImages || []).map(x => x.file).sort();
  if (JSON.stringify(origSec1Imgs) !== JSON.stringify(newSec1Imgs)) {
    errors.push(`Section 1 images mismatch: expected [${origSec1Imgs.join(',')}], got [${newSec1Imgs.join(',')}]`);
  }
  const origSec5Imgs = (origParsed.refImages || []).map(x => x.file).sort();
  const newSec5Imgs = (newParsed.refImages || []).map(x => x.file).sort();
  if (JSON.stringify(origSec5Imgs) !== JSON.stringify(newSec5Imgs)) {
    errors.push(`Section 5 images mismatch: expected [${origSec5Imgs.join(',')}], got [${newSec5Imgs.join(',')}]`);
  }
  for (const line of upgradedMd.split('\n')) {
    if ((line.match(/!\[/g) || []).length > 1) {
      errors.push('Multiple image tags on the same line.');
      break;
    }
  }

  // Section 1 cleanliness & order checks
  const b = newParsed.brief;
  if (/^\s*Portrait:/im.test(b) || /Picture credit|Wikimedia Commons/i.test(b)) {
    errors.push('Section 1 still contains Portrait or Wikimedia credit text.');
  }
  if (origSec1Imgs.length === 0 && /\b(?:see attached(?:\s+photo|\s+image)?|attached\s+below|below\s+picture|images?\s+attached\s+below|sent\s+the\s+below\s+picture|uploaded\s+to\s+record)\b/i.test(b)) {
    errors.push('Section 1 still claims an attached/uploaded image when none is supplied.');
  }
  const idxPmh = b.search(/^### Past Medical History\s*$/im);
  const idxMed = b.search(/^### Medication History\s*$/im);
  const idxNotes = b.search(/^### Medical Notes & Reason for Consultation\s*$/im);
  if (idxPmh < 0 || idxMed < 0 || idxNotes < 0) {
    errors.push('Section 1 missing required headings (Past Medical History / Medication History / Medical Notes & Reason for Consultation).');
  } else if (idxPmh > idxNotes || idxMed > idxNotes) {
    errors.push('PMH or Medication History appeared below Medical Notes & Reason for Consultation.');
  }

  // Section 2 performerBrief + openingSections invariants
  const a = newParsed.actor;
  if (!/^### Role Summary\s*$/im.test(a)) errors.push('Section 2 missing ### Role Summary');
  if (!/^### Opening Sentence\s*$/im.test(a)) errors.push('Section 2 missing ### Opening Sentence');
  if (!/^### Open History\s*$/im.test(a)) errors.push('Section 2 missing ### Open History');
  for (const h of ['Ideas', 'Concerns', 'Expectations']) {
    if (!new RegExp(`^${h}\\s*$`, 'im').test(a)) errors.push(`Section 2 missing standalone "${h}" heading`);
  }
  if (!/^How to React:?\s*$/im.test(a)) errors.push('Section 2 missing standalone "How to React:" heading');
  const openText = a.split(/^### Opening Sentence\s*$/im)[1]?.split(/^### /m)[0]?.trim() || '';
  if (!openText || openText.length < 8) errors.push('Opening Sentence is empty.');

  // Section 3 markingSchedule checks
  try {
    const sched = markingSchedule(newParsed);
    for (const d of [1, 2, 3]) {
      const domCrit = sched.criteria.filter(k => k.domain === d);
      if (domCrit.length < 2) errors.push(`Domain ${d} has <2 criteria`);
      if (domCrit.some(k => k.source === 'studio-general')) errors.push(`Domain ${d} fell back to studio-general`);
    }
  } catch (e) {
    errors.push(`markingSchedule failed: ${e.message}`);
  }

  return { ok: errors.length === 0, errors, newParsed };
}

function buildUserPrompt(origParsed, origRaw) {
  const mod = expectedModality(origParsed, origRaw.split(/^## [1-5]\./m)[0] || '');
  const s1Imgs = extractImageList(origParsed.brief);
  const s5Imgs = extractImageList(origParsed.references);
  return [
    `FILENAME: ${origParsed.file}`,
    `SOURCE PLATFORM: ${origParsed.sourcePlatform}`,
    `REQUIRED MODALITY: ${mod}`,
    `REQUIRED CALLER GENDER: ${origParsed.gender === 'm' ? 'male' : 'female'} (caller: ${origParsed.callerName || origParsed.patientName})`,
    `SUPPLIED SECTION 1 IMAGES (${s1Imgs.length}): ${s1Imgs.length ? s1Imgs.map(i => `images/${i.base}`).join(', ') : 'NONE'}`,
    `SUPPLIED SECTION 5 IMAGES (${s5Imgs.length}): ${s5Imgs.length ? s5Imgs.map(i => `images/${i.base}`).join(', ') : 'NONE'}`,
    '',
    'ORIGINAL CASE MARKDOWN:',
    origRaw,
  ].join('\n');
}

function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {}
  return { model: MODEL, startedAt: new Date().toISOString(), items: {} };
}

function saveState(st) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const tmp = STATE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8');
  fs.renameSync(tmp, STATE_PATH);
}

const sha1 = s => crypto.createHash('sha1').update(String(s || ''), 'utf8').digest('hex').slice(0, 12);

async function processOne(sa, entry) {
  const fullPath = path.join(CASES_DIR, entry.file);
  const origRaw = fs.readFileSync(fullPath, 'utf8');
  const origHash = sha1(origRaw);
  let origParsed;
  try {
    origParsed = parseCaseMarkdown(origRaw, entry.file, entry.number, false);
  } catch (e) {
    throw Error(`Original parse failed: ${e.message}`);
  }

  const userPrompt = buildUserPrompt(origParsed, origRaw);
  const instructions = SYSTEM_PROMPT + '\nDistinguish the caller from the patient. Preserve both identities, roles and genders. In the Role Summary identify the speaker before describing anyone else. Use the supplied caller gender only for the speaking role. Do not change the patient record to match a proxy.';
  let candidate = unwrapMarkdown(await callVertexPro(sa, instructions, userPrompt));
  let check = validateUpgraded(entry.file, origParsed, origRaw, candidate);

  if (!check.ok) {
    log(`[REPAIR] ${entry.file}: ${check.errors.join(' | ')}`);
    const repairPrompt = [
      userPrompt,
      '',
      'YOUR PREVIOUS DRAFT FAILED THESE VALIDATION CHECKS:',
      ...check.errors.map(e => `- ${e}`),
      '',
      'PREVIOUS DRAFT:',
      candidate,
      '',
      'Fix EVERY validation error listed above and return the complete corrected Markdown document only.',
    ].join('\n');
    candidate = unwrapMarkdown(await callVertexPro(sa, instructions, repairPrompt));
    check = validateUpgraded(entry.file, origParsed, origRaw, candidate);
  }

  if (!check.ok) {
    throw Error(`Validation failed after repair: ${check.errors.join(' | ')}`);
  }

  if (!DRY_RUN) {
    const tmp = fullPath + '.tmp';
    fs.writeFileSync(tmp, candidate, 'utf8');
    fs.renameSync(tmp, fullPath);
  } else {
    fs.mkdirSync(path.join(DATA_DIR, 'case-upgrade-previews'), { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, 'case-upgrade-previews', entry.file), candidate, 'utf8');
  }
  return { origHash, newHash: sha1(candidate), bytes: Buffer.byteLength(candidate, 'utf8'), dryRun: DRY_RUN };
}

async function main() {
  const sa = loadVertexServiceAccountOnly();
  const bank = loadBank(CASES_DIR);
  const state = loadState();
  state.model = MODEL;
  state.project = sa.project_id;

  let targets = bank.filter(c => {
    if (RETRY_FAILED && state.items[c.file]?.status !== 'failed') return false;
    if (ONLY_PATTERN) {
      const pats = ONLY_PATTERN.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
      if (pats.length && !pats.some(p => c.file.toLowerCase().includes(p))) return false;
    }
    if (!FORCE) {
      const prev = state.items[c.file];
      const curHash = sha1(fs.readFileSync(path.join(CASES_DIR, c.file), 'utf8'));
      if (prev?.status === 'done' && !prev?.dryRun && (prev.newHash === curHash || prev.origHash === curHash)) return false;
    }
    return true;
  });
  if (LIMIT > 0) targets = targets.slice(0, LIMIT);

  log(`Start case-upgrade: totalBank=${bank.length}, pending=${targets.length}, concurrency=${CONCURRENCY}, model=${MODEL}, project=${sa.project_id}, dryRun=${DRY_RUN}`);
  if (!targets.length) {
    log('Nothing to process.');
    return;
  }

  let idx = 0, ok = 0, fail = 0;
  let stateLock = Promise.resolve();
  const updateItem = (file, data) => {
    stateLock = stateLock.then(() => {
      state.items[file] = data;
      saveState(state);
    });
    return stateLock;
  };

  const worker = async wid => {
    while (idx < targets.length) {
      const entry = targets[idx++];
      log('[W'+wid+'] Starting '+idx+'/'+targets.length+' (case '+entry.number+')');
      try {
        const res = await processOne(sa, entry);
        ok++;
        if (!DRY_RUN) await updateItem(entry.file, { status: 'done', ...res, updatedAt: new Date().toISOString() });
        if (ok <= 5 || ok % 15 === 0 || ok + fail === targets.length) {
          log(`[W${wid}] OK ${ok}/${targets.length} (fail=${fail}) · ${entry.file} (${res.bytes} B)`);
        }
      } catch (e) {
        fail++;
        if (!DRY_RUN) await updateItem(entry.file, { status: 'failed', error: e.message, updatedAt: new Date().toISOString() });
        log(`[W${wid}] FAIL ${entry.file}: ${e.message}`);
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1)));
  log(`COMPLETE: ${ok} succeeded, ${fail} failed out of ${targets.length}.`);
  if (fail > 0 && ok === 0) process.exitCode = 1;
}

main().catch(e => {
  log(`FATAL: ${e.message}`);
  process.exit(1);
});
