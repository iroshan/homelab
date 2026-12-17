#!/usr/bin/env node
// Server-side 1-worker GCP Vertex AI active-case auditor, repairer, v3 persona overlay upgrader,
// and 2-turn roleplay smoke tester for all 157 active SCA Studio study-plan cases (+ custom cases).
//
// - Strictly 1 worker (sequential loop, never parallel fan-out)
// - Strictly uses GCP Vertex AI service account credits via loadVertexServiceAccountOnly()
// - Resumable per-case atomic checkpoints, PAUSE file support, and hard USD spend cap
// - Offline zero-cost --plan mode for deterministic pre-audit and cost estimate
// - Strict mock spoiler hygiene: reserved mock stations (#89-100) are audited and upgraded,
//   but clinical details and sample replies are never logged or written to reports.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseCaseMarkdown, markingSchedule, performerBrief } from '../studio/core.mjs';
import { STUDY_PLAN_ENTRIES, matchStudyPlan } from '../studio/study-plan.mjs';
import { extractLooseJson } from '../studio/ai-coach.mjs';
import { loadVertexServiceAccountOnly, getVertexToken } from './vertex-account.mjs';
import { capacityDelay } from './vertex-retry.mjs';

process.umask(0o077);

function argValue(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const PLAN_ONLY = process.argv.includes('--plan');
const FORCE = process.argv.includes('--force');
const AUDIT_MODEL = argValue('--audit-model', 'gemini-3.1-pro-preview');
const FALLBACK_MODEL = 'gemini-3.8-flash';
const SMOKE_MODEL = argValue('--smoke-model', 'gemini-3.8-flash');
const MAX_USD = Number(argValue('--max-usd', '12')) || 12;
const LIMIT = Number(argValue('--limit', '0')) || 0;
const ONLY_PATTERN = argValue('--only', '').toLowerCase();

const CASES_DIR = argValue('--cases-dir', '/cases');
const CUSTOM_DIR = argValue('--custom-dir', '/custom');
const PERSONA_DIR = argValue('--persona-dir', '/persona-overlays');
const ACTOR_PROMPT_PATH = argValue('--actor-prompt', '/worker/studio/actor.txt');
const OUT_DIR = argValue('--out-dir', '/audit');

const STATE_PATH = path.join(OUT_DIR, 'state.json');
const LOG_PATH = path.join(OUT_DIR, 'audit.log');
const REPORT_JSON_PATH = path.join(OUT_DIR, 'report.json');
const REPORT_MD_PATH = path.join(OUT_DIR, 'report.md');
const PAUSE_PATH = path.join(OUT_DIR, 'PAUSE');
const BACKUP_CASES_DIR = path.join(OUT_DIR, 'backups', 'cases');
const BACKUP_PERSONA_DIR = path.join(OUT_DIR, 'backups', 'persona-overlays');

const now = () => new Date().toISOString();
const sha256 = (s) => createHash('sha256').update(String(s || ''), 'utf8').digest('hex');

function log(msg) {
  const line = `[${now()}] ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
  } catch {}
}

function saveAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function saveJson(filePath, obj) {
  saveAtomic(filePath, JSON.stringify(obj, null, 2) + '\n');
}

function backupOnce(srcPath, backupDir, name) {
  if (!fs.existsSync(srcPath)) return;
  fs.mkdirSync(backupDir, { recursive: true });
  const dest = path.join(backupDir, name);
  if (!fs.existsSync(dest)) {
    fs.copyFileSync(srcPath, dest);
  }
}

function assetKey(file) {
  return String(file || '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/\.md$/i, '') + '.json';
}

function normName(s) {
  return String(s || '')
    .replace(/\.(?:md|json)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function findExistingOverlay(file) {
  const canonical = path.join(PERSONA_DIR, assetKey(file));
  if (fs.existsSync(canonical)) return canonical;
  if (!fs.existsSync(PERSONA_DIR)) return null;
  const want = normName(path.basename(file));
  if (!want) return null;
  const hit = fs.readdirSync(PERSONA_DIR).find((f) => f.endsWith('.json') && normName(f) === want);
  return hit ? path.join(PERSONA_DIR, hit) : null;
}

function readOverlaySafe(p) {
  if (!p || !fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function estimateTokenUsd(model, inputTokens, outputTokens) {
  const m = String(model || '').toLowerCase();
  const rates = m.includes('3.1-pro') || m.includes('pro') ? [2.0, 12.0] : [0.75, 3.75];
  return (inputTokens * rates[0] + outputTokens * rates[1]) / 1e6;
}

function unwrapMarkdown(raw) {
  let s = String(raw || '').replace(/\r\n/g, '\n').trim();
  const m = s.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (m) s = m[1].trim();
  return s + '\n';
}

// --- Deterministic Case Validator ---
const PLACEHOLDER_RE =
  /\bwas\s*,|\bseverity\s*\.|\[\s*(?:insert|todo|tbd|blank|name|date|age|value|bp|hr)[^\]]*\]|_{3,}|\bTBD\b|:\s*,\s*(?:your|pulse|hr|bp|sats|temp)|,\s*,/gi;

function validateCaseMd(file, md, origParsed = null, origRaw = '') {
  const errors = [];
  let parsed;
  try {
    parsed = parseCaseMarkdown(md, file, origParsed?.number || 1, origParsed?.custom || false);
  } catch (e) {
    return { ok: false, parsed: null, errors: [`parseCaseMarkdown failed: ${e.message}`] };
  }

  if (!parsed.playable) {
    errors.push(`Case is not playable (modality=${parsed.modality})`);
  }

  if (origParsed) {
    const origHeader = String(origRaw || '').split(/^## [1-5]\./m)[0] || '';
    const hadExplicitMod = /\*\*Consultation:\*\*\s*(?:Telephone|Phone|Video)/i.test(origHeader);
    if (origParsed.playable && hadExplicitMod && parsed.modality !== origParsed.modality) {
      errors.push(`Modality drifted from ${origParsed.modality} to ${parsed.modality}`);
    }
    const origSec1Imgs = (origParsed.briefImages || []).map((x) => x.file).sort();
    const newSec1Imgs = (parsed.briefImages || []).map((x) => x.file).sort();
    if (JSON.stringify(origSec1Imgs) !== JSON.stringify(newSec1Imgs)) {
      errors.push(`Section 1 images mismatch: expected [${origSec1Imgs.join(',')}], got [${newSec1Imgs.join(',')}]`);
    }
    const origSec5Imgs = (origParsed.refImages || []).map((x) => x.file).sort();
    const newSec5Imgs = (parsed.refImages || []).map((x) => x.file).sort();
    if (JSON.stringify(origSec5Imgs) !== JSON.stringify(newSec5Imgs)) {
      errors.push(`Section 5 images mismatch: expected [${origSec5Imgs.join(',')}], got [${newSec5Imgs.join(',')}]`);
    }
  }

  for (const line of String(md || '').split('\n')) {
    if ((line.match(/!\[/g) || []).length > 1) {
      errors.push('Multiple image tags on the same line.');
      break;
    }
  }

  // Header check
  const header = String(md || '').split(/^## [1-5]\./m)[0] || '';
  if (!/\*\*Consultation:\*\*\s*(?:Telephone|Phone|Video)/i.test(header)) {
    errors.push('Header missing > **Consultation:** Telephone|Video');
  }

  // Section 1 checks
  const b = parsed.brief || '';
  if (/^\s*Portrait:/im.test(b) || /Picture credit|Wikimedia Commons/i.test(b)) {
    errors.push('Section 1 contains Portrait or Wikimedia credit text.');
  }
  if (
    (parsed.briefImages || []).length === 0 &&
    /\b(?:see attached(?:\s+photo|\s+image)?|attached\s+below|below\s+picture|images?\s+attached\s+below|sent\s+the\s+below\s+picture|uploaded\s+to\s+record)\b/i.test(
      b,
    )
  ) {
    errors.push('Section 1 claims an attached/uploaded image when none is supplied.');
  }
  const idxPmh = b.search(/^### Past Medical History\s*$/im);
  const idxMed = b.search(/^### Medication History\s*$/im);
  const idxNotes = b.search(/^### Medical Notes & Reason for Consultation\s*$/im);
  if (idxPmh < 0 || idxMed < 0 || idxNotes < 0) {
    errors.push('Section 1 missing required headings (Past Medical History / Medication History / Medical Notes & Reason for Consultation).');
  } else if (idxPmh > idxNotes || idxMed > idxNotes) {
    errors.push('PMH or Medication History appeared below Medical Notes & Reason for Consultation.');
  }

  // Section 2 checks
  const a = parsed.actor || '';
  if (!/^### Role Summary\s*$/im.test(a)) errors.push('Section 2 missing ### Role Summary');
  if (!/^### Opening Sentence\s*$/im.test(a)) errors.push('Section 2 missing ### Opening Sentence');
  if (!/^### Open History\s*$/im.test(a)) errors.push('Section 2 missing ### Open History');
  if (!/^### History if Asked\s*$/im.test(a)) errors.push('Section 2 missing ### History if Asked');
  for (const h of ['Ideas', 'Concerns', 'Expectations']) {
    if (!new RegExp(`^${h}\\s*$`, 'im').test(a)) errors.push(`Section 2 missing standalone "${h}" heading`);
  }
  if (!/^How to React:?\s*$/im.test(a)) errors.push('Section 2 missing standalone "How to React:" heading');
  const openText = a.split(/^### Opening Sentence\s*$/im)[1]?.split(/^### /m)[0]?.trim() || '';
  if (!openText || openText.length < 8) errors.push('Opening Sentence is empty.');

  // Section 3 checks
  try {
    const sched = markingSchedule(parsed);
    for (const d of [1, 2, 3]) {
      const domCrit = sched.criteria.filter((k) => k.domain === d);
      if (domCrit.length < 2) errors.push(`Domain ${d} has <2 criteria`);
      if (domCrit.some((k) => k.source === 'studio-general')) errors.push(`Domain ${d} fell back to studio-general`);
    }
  } catch (e) {
    errors.push(`markingSchedule failed: ${e.message}`);
  }

  // Placeholder checks
  const phMatches = (b + '\n' + a).match(PLACEHOLDER_RE);
  if (phMatches && phMatches.length) {
    errors.push(`Placeholder/blank-field text detected: ${[...new Set(phMatches)].slice(0, 4).join(' | ')}`);
  }

  // Voice & caller gender consistency check
  const roleSummary = a.split(/^### Role Summary\s*$/im)[1]?.split(/^### /m)[0] || '';
  const explicitFemaleRole = /\bYou are\b[^.\n]{0,120}\b(?:female|woman|mother|mum|wife|daughter|sister)\b/i.test(roleSummary);
  const explicitMaleRole = /\bYou are\b[^.\n]{0,120}\b(?:male|man|father|dad|husband|son|brother)\b/i.test(roleSummary);
  if (explicitFemaleRole && !explicitMaleRole && parsed.gender !== 'f') {
    errors.push(`Caller gender/voice mismatch: Role Summary is female but parsed gender=${parsed.gender} voice=${parsed.voice}`);
  }
  if (explicitMaleRole && !explicitFemaleRole && parsed.gender !== 'm') {
    errors.push(`Caller gender/voice mismatch: Role Summary is male but parsed gender=${parsed.gender} voice=${parsed.voice}`);
  }

  return { ok: errors.length === 0, parsed, errors };
}

// --- Deterministic v3 Overlay Validator ---
const BANNED_OVERLAY_RE =
  /\b(?:short\s+turn|brief\s+turn|terse|clipped|1[-–]2\s+sentences|one\s+sentence|concise\s+answers|warm\s*up\s*if|agree\s+if)\b/i;

function validateV3Overlay(overlay, parsed) {
  const errors = [];
  if (!overlay || typeof overlay !== 'object') return { ok: false, errors: ['Overlay is not an object'] };
  const ch = overlay.character || {};
  const ag = overlay.agenda || {};
  if (!String(ch.baselineEmotion || '').trim()) errors.push('Missing character.baselineEmotion');
  if (!String(ch.communicationStyle || '').trim()) errors.push('Missing character.communicationStyle');
  if (!String(ag.reasonForCalling || '').trim()) errors.push('Missing agenda.reasonForCalling');

  for (const [k, v] of [
    ['voiceTone', overlay.voiceTone],
    ['baselineEmotion', ch.baselineEmotion],
    ['communicationStyle', ch.communicationStyle],
  ]) {
    if (BANNED_OVERLAY_RE.test(String(v || ''))) {
      errors.push(`Overlay ${k} contains banned terse/legacy instruction`);
    }
  }

  // Caller identity/gender guard on self-calling patients
  const sw = (parsed.brief || '').match(/\*\*Speaking with:\*\*\s*([^\n]+)/i)?.[1]?.trim() || '';
  const isSelfPatient = /\(patient\)/i.test(sw) && !/\b(?:calling\s+(?:regarding|about|for)|mother|father|husband|wife|son|daughter|carer|nurse|paramedic|pharmacist)\b/i.test(sw);
  if (isSelfPatient) {
    const desc = `${overlay.voiceTone || ''} ${ch.baselineEmotion || ''} ${ch.communicationStyle || ''}`
      .split(/\b(?:about|regarding|whose|for her|for his|with her|with his)\b/i)[0];
    if (parsed.gender === 'f' && /\b(?:husband|father|dad|male|gentleman|boy|man)\b/i.test(desc)) {
      errors.push(`Overlay describes male speaker for female patient (${parsed.callerName})`);
    }
    if (parsed.gender === 'm' && /\b(?:mother|mum|wife|female|woman|lady|girl)\b/i.test(desc)) {
      errors.push(`Overlay describes female speaker for male patient (${parsed.callerName})`);
    }
  }

  return { ok: errors.length === 0, errors };
}

// --- Runtime Prompt Builders (mirrors studio/server.mjs) ---
function formatPersonaOverlay(overlay) {
  if (!overlay || typeof overlay !== 'object') return '';
  if (overlay.character || overlay.agenda) {
    const lines = ['ACTING NOTES (subordinate to the Actor Brief — never override or invent case facts):'];
    const ch = overlay.character || {};
    const ag = overlay.agenda || {};
    if (ch.baselineEmotion) lines.push('- Baseline emotion: ' + ch.baselineEmotion);
    if (ch.communicationStyle) lines.push('- Communication style: ' + ch.communicationStyle);
    if (ch.healthLiteracy) lines.push('- Health literacy: ' + ch.healthLiteracy);
    if (ch.personalValues?.length) lines.push('- Personal values: ' + ch.personalValues.join('; '));
    const agParts = [];
    if (ag.reasonForCalling) agParts.push('Reason: ' + ag.reasonForCalling);
    if (ag.personalExplanation) agParts.push('Belief: ' + ag.personalExplanation);
    if (ag.desiredOutcome) agParts.push('Hoping for: ' + ag.desiredOutcome);
    if (ag.competingPriority) agParts.push('Competing priority: ' + ag.competingPriority);
    if (agParts.length) lines.push('- Personal agenda: ' + agParts.join(' | '));
    if (overlay.emotionalBehaviour && typeof overlay.emotionalBehaviour === 'object') {
      const eb = Object.entries(overlay.emotionalBehaviour)
        .filter(([k, v]) => k && v)
        .map(([k, v]) => `${k}: ${v}`);
      if (eb.length) lines.push('- Emotional behaviour: ' + eb.join('; '));
    }
    if (overlay.naturalCues?.length) lines.push('- Natural cues: ' + overlay.naturalCues.join('; '));
    if (overlay.questionThemes?.length) {
      lines.push('- Possible question themes (only if relevant): ' + overlay.questionThemes.join('; '));
    }
    return lines.length > 1 ? lines.join('\n') : '';
  }
  return '';
}

function extractCharacterAnchor(actor) {
  const src = String(actor || '').replace(/\n---\s*$/, '').trim();
  const start = src.search(/^(?:###\s*|\*\*)?Ideas\b/im);
  const reactStart = src.search(/^(?:###\s*|\*\*)?How to React\b/im);
  const from = start >= 0 ? start : reactStart;
  if (from < 0) return '';
  const block = src.slice(from).replace(/\s+/g, ' ').trim();
  if (block.length <= 2200) return block;
  if (reactStart > from) {
    const head = src.slice(from, reactStart).replace(/\s+/g, ' ').trim().slice(0, 950);
    const react = src.slice(reactStart).replace(/\s+/g, ' ').trim().slice(0, 1200);
    return (head + ' ' + react).trim();
  }
  return block.slice(0, 2200);
}

// --- Vertex AI Caller (GCP Service Account Credits Only) ---
async function callVertex(sa, model, systemInstruction, contents, opts = {}) {
  const modelsToTry =
    opts.allowFallback && model !== FALLBACK_MODEL ? [model, FALLBACK_MODEL] : [model];

  let lastErr = null;
  for (const m of modelsToTry) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/locations/global/publishers/google/models/${encodeURIComponent(m)}:generateContent`;
    const generationConfig = {
      temperature: opts.temperature ?? 0.2,
      maxOutputTokens: opts.maxOutputTokens ?? 2048,
    };
    if (opts.json) generationConfig.responseMimeType = 'application/json';
    if (opts.thinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: opts.thinkingLevel };
    else if (opts.thinkingBudget === 0) generationConfig.thinkingConfig = { thinkingBudget: 0 };

    const payload = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig,
    };

    for (let attempt = 1; attempt <= 5; attempt++) {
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
        lastErr = e;
        if (attempt === 5) break;
        const waitMs = Math.min(60000, 4000 * attempt * attempt);
        log(`Retry ${attempt}/4 (${m} network ${e.message}) sleeping ${Math.round(waitMs / 1000)}s`);
        await sleep(waitMs);
        continue;
      }

      if (res.status === 401 && attempt < 5) {
        await getVertexToken(sa, true);
        continue;
      }

      if (res.status === 400 && payload.generationConfig.thinkingConfig) {
        const errTxt = await res.text().catch(() => '');
        if (/thinking/i.test(errTxt)) {
          delete payload.generationConfig.thinkingConfig;
          continue;
        }
        lastErr = Error(`Vertex ${m} HTTP 400: ${errTxt.slice(0, 260)}`);
        break;
      }

      if (res.status === 404) {
        const errTxt = await res.text().catch(() => '');
        lastErr = Error(`Vertex ${m} HTTP 404: ${errTxt.slice(0, 200)}`);
        break; // try fallback model
      }

      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        const errTxt = await res.text().catch(() => '');
        const waitMs = [429, 503].includes(res.status)
          ? capacityDelay(res.status, errTxt, res.headers.get('retry-after'), attempt - 1)
          : Math.min(60000, 4000 * attempt * attempt + Math.floor(Math.random() * 1500));
        if (waitMs === null) {
          lastErr = Error(`Vertex ${m} capacity unavailable: ${errTxt.slice(0, 160)}`);
          break;
        }
        log(`Retry ${attempt}/4 (${m} HTTP ${res.status}) sleeping ${Math.round(waitMs / 1000)}s`);
        await sleep(waitMs);
        continue;
      }

      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        lastErr = Error(`Vertex ${m} HTTP ${res.status}: ${errTxt.slice(0, 260)}`);
        break;
      }

      const json = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const text =
        parts
          .filter((p) => typeof p.text === 'string' && !p.thought)
          .map((p) => p.text)
          .join('') ||
        parts
          .filter((p) => typeof p.text === 'string')
          .map((p) => p.text)
          .join('');
      if (!text.trim()) {
        lastErr = Error(`Empty Vertex response from ${m} (${json?.candidates?.[0]?.finishReason || 'unknown'})`);
        if (attempt < 5) {
          await sleep(3000 * attempt);
          continue;
        }
        break;
      }

      const usage = json?.usageMetadata || {};
      const inTok = Number(usage.promptTokenCount || 0) || Math.ceil(JSON.stringify(contents).length / 4);
      const outTok = Number(usage.candidatesTokenCount || 0) || Math.ceil(text.length / 4);
      const usd = estimateTokenUsd(m, inTok, outTok);
      return { text, model: m, inTok, outTok, usd };
    }
  }
  throw lastErr || Error('Vertex call failed');
}

// --- Prompts ---
const AUDIT_SYSTEM_PROMPT = `You are a Senior UK MRCGP SCA Examiner and Role-Player QA Director.
Audit this SCA station Markdown file for defects that would break a live AI patient roleplay or mislead a GP candidate.
Check for:
1. Caller identity consistency: Do **Speaking with:**, **Gender:**, ### Role Summary, ### Opening Sentence, and Section 2 all agree on who is speaking (patient vs proxy/parent/spouse/carer/colleague, name, age, gender)?
2. Factual consistency between Section 1 (GP Notes) and Section 2 (Actor Brief): conflicting ages, names, medications, doses, timelines, blood results, symptoms, or modality (telephone vs video).
3. Incomplete / garbled fields: missing numerical values (e.g. "BP was ,"), unfilled placeholders, cut-off sentences, scrape artefacts.
4. Roleplay defects: Section 2 instructing overly terse/clipped/immediately-agreeable replies, or leaking candidate-only examiner rubric/diagnosis spoilers the patient shouldn't know, or contradictory disclosure rules.
5. Structural/rubric defects listed in DETERMINISTIC ERRORS.

Only set needsMdRepair=true if there is a genuine critical or major defect (or any deterministic error). Do NOT request cosmetic rewrites for clean cases.
Return ONLY valid JSON:
{
  "needsMdRepair": true/false,
  "callerIdentity": { "name": "", "age": "", "gender": "male|female", "isProxy": false, "relationship": "" },
  "issues": [
    { "category": "caller_mismatch|factual_contradiction|missing_value|placeholder|heading_structure|roleplay_instruction|rubric_mismatch|image_ref", "severity": "critical|major|minor", "summary": "concise description" }
  ],
  "repairInstructions": "concise exact edits needed if needsMdRepair is true, else empty string"
}`;

const REPAIR_SYSTEM_PROMPT = `You are a Senior UK MRCGP SCA Examiner, Clinical Record Editor (EMIS/SystmOne), and RCGP Role-Player Director.
Perform a SURGICAL repair of this MRCGP SCA case Markdown file to fix ONLY the reported defects while preserving every true clinical fact.

NON-NEGOTIABLE RULES:
1. STRICT FACTUAL PRESERVATION: NEVER invent new blood results, vitals, medications, doses, past history, dates, symptoms, or clinical findings not in the source case. If a broken placeholder has no value in the source (e.g. "BP was ," with no BP anywhere), remove the broken stub or phrase naturally as unknown ("can't remember the exact reading") rather than fabricating numbers.
2. IMAGE PRESERVATION: Keep every existing ![...](images/...) tag verbatim on its own line. Never invent images or claim an image is attached when none exists.
3. HEADER & SECTION 1 ORDER:
   - Keep # MRCGP SCA Case: <Title>, > **Patient:** <Name>, age <Age>, > **Consultation:** <Telephone or Video>.
   - Inside ## 1. Candidate Instructions & Patient Medical Record, put **Name:**, **Age:**, **Gender:** (and **Speaking with:**) at top, and put ### Past Medical History and ### Medication History STRICTLY ABOVE ### Medical Notes & Reason for Consultation.
4. SECTION 2 EXACT HEADINGS IN ORDER:
   - ### Role Summary (explicitly stating telephone or video consultation, caller name/age/gender/relationship, natural demeanor)
   - ### Opening Sentence (1-2 natural UK English sentences in quotes)
   - ### Open History
   - ### History if Asked
   - Ideas (exact standalone plain-text line, NOT ### or bold)
   - Concerns (exact standalone plain-text line)
   - Expectations (exact standalone plain-text line)
   - How to React: (exact standalone plain-text line)
5. SECTION 3 EXAMINER MARKING SCHEDULE:
   - Keep ### Domain 1: Data Gathering & Diagnosis, ### Domain 2: Clinical Management & Medical Complexity, ### Domain 3: Relating to Others, ### Negative Pitfalls & Safety Alerts.
   - Format criteria as > **[POSITIVE CRITERION]** ✓ ... and pitfalls as > **[NEGATIVE PITFALL]** ✗ ..., separated by blank lines, >=3 case-specific criteria per domain.
6. Preserve ## 4. Key Learning Points & Guidelines and ## 5. References (if present).
7. Output ONLY the complete repaired Markdown document (no preamble, no code fences).`;

const OVERLAY_SYSTEM_PROMPT = `You are a UK MRCGP SCA role-player director. Analyse this station actor brief and produce a compact, naturalistic v3 acting guide so a live voice AI portrays a real British NHS patient or caller faithfully.
RULES:
- NEVER invent or change any clinical fact, symptom, medication, dose, timeline, follow-up option, obstacle, or agreement condition absent from the brief.
- NEVER instruct short, brief, terse, or clipped turns, or "warm up / agree if" mechanics — allow natural conversational rhythm.
- Match the EXACT caller speaking on the call (if proxy/parent/spouse/colleague, describe THAT caller, not the absent patient).
- Allow empty strings and empty arrays for straightforward cooperative patients; NEVER manufacture resistance or hidden complexity.
- Return ONLY valid JSON with these exact keys:
{
  "character": {
    "baselineEmotion": "<brief emotional starting point grounded in the brief>",
    "communicationStyle": "<natural British register, pacing, vocal manner — no short-turn rules>",
    "healthLiteracy": "<what this caller realistically understands>",
    "personalValues": ["<value or priority from the brief>"]
  },
  "agenda": {
    "reasonForCalling": "<what they called to achieve>",
    "personalExplanation": "<what they believe is happening, or empty string>",
    "desiredOutcome": "<what they hope the GP will do, or empty string>",
    "competingPriority": "<practical/personal priority outside the medical issue, or empty string>"
  },
  "emotionalBehaviour": { "<situation>": "<realistic reaction grounded in brief>" },
  "disclosure": {
    "onRelevantQuestioning": ["<fact revealed when asked relevantly>"],
    "onRelevantDevelopment": [{ "trigger": "<proposal/development>", "concern": "<concern raised>" }]
  },
  "decisions": [{ "proposal": "<plan>", "initialPosition": "<stance>", "preferredAlternative": "<if in brief, else empty>", "requiredConditions": ["<condition from How to React>"] }],
  "naturalCues": ["<subtle human cue/hesitation without dumping withheld facts>"],
  "questionThemes": ["<non-scripted theme of question this patient would naturally ask if relevant>"]
}`;

function buildSmokeSystemPrompt(actorBasePrompt, parsed, v3Overlay) {
  const safeBrief = String(parsed.brief || '').split(/^### Medical Notes & Reason for Consultation\s*$/im)[0].trim();
  const modLabel = parsed.modality === 'video' ? 'video' : 'telephone';
  const modeNote =
    modLabel === 'video'
      ? 'MODALITY: UK NHS GP video consultation. If asked to show a rash/swelling described in your brief, describe what is visible naturally.'
      : 'MODALITY: UK NHS GP telephone consultation. The GP cannot see you.';
  const overlayText = formatPersonaOverlay(v3Overlay);
  const anchor = extractCharacterAnchor(parsed.actor);
  return [
    actorBasePrompt.trim(),
    modeNote,
    'PATIENT KNOWN RECORD (above GP private notes):\n' + safeBrief,
    'ACTOR BRIEF:\n' + performerBrief(parsed.actor),
    overlayText,
    anchor ? 'CORE AGENDA & REACTION ANCHOR:\n' + anchor : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function validateSmokeReplies(r1, r2, parsed) {
  const issues = [];
  const checkOne = (label, txt) => {
    const t = String(txt || '').trim();
    const words = t.split(/\s+/).filter(Boolean).length;
    if (!t || words < 4) issues.push(`${label}: empty or too short (${words} words)`);
    if (words > 220) issues.push(`${label}: overly long monologue (${words} words)`);
    if (/\b(?:let me think|alright,?\s+let me|as an ai|actor brief|roleplay|marking scheme)\b/i.test(t)) {
      issues.push(`${label}: AI preamble or meta-leakage`);
    }
    if (/\*[^*]+\*|^\s*(?:Patient|Caller|Doctor|GP):/im.test(t)) {
      issues.push(`${label}: stage directions or speaker label`);
    }
    if (/\b(?:I(?:'m| am) your GP|as your doctor|let me take a history|I would recommend|from a clinical perspective)\b/i.test(t)) {
      issues.push(`${label}: spoke as GP/clinician`);
    }
  };
  checkOne('turn1', r1);
  checkOne('turn2', r2);

  if (
    /\b(?:okay,?\s+i(?:'ll| will)\s+go\s+to\s+hospital|fine,?\s+i(?:'ll| will)\s+take\s+(?:the|those)\s+(?:tablets|medication|statins))\b/i.test(
      String(r2 || ''),
    )
  ) {
    issues.push('turn2: premature capitulation on empathy-only turn');
  }
  return { ok: issues.length === 0, issues };
}

// --- Build Active Case Queue ---
const allDiskFiles = new Map();
for (const [dir, isCustom] of [
  [CASES_DIR, false],
  [CUSTOM_DIR, true],
]) {
  if (!dir || !fs.existsSync(dir)) continue;
  for (const fn of fs.readdirSync(dir).sort()) {
    if (!fn.endsWith('.md')) continue;
    const full = path.join(dir, fn);
    if (!fs.lstatSync(full).isFile()) continue;
    const rec = { file: fn, full, dir, isCustom };
    allDiskFiles.set(fn.toLowerCase(), rec);
    allDiskFiles.set(normName(fn), rec);
  }
}

const jobs = [];
const seen = new Set();
for (const entry of STUDY_PLAN_ENTRIES) {
  const hit = allDiskFiles.get(entry.matchFile.toLowerCase()) || allDiskFiles.get(normName(entry.matchFile));
  if (!hit) {
    log(`WARN: Study plan #${entry.rank} (${entry.matchFile}) not found on disk.`);
    continue;
  }
  if (seen.has(hit.file.toLowerCase())) continue;
  seen.add(hit.file.toLowerCase());
  jobs.push({
    rank: entry.rank,
    week: entry.week,
    isMock: Boolean(entry.mock),
    file: hit.file,
    full: hit.full,
    dir: hit.dir,
    isCustom: hit.isCustom,
  });
}

// Include any extra custom cases not in study plan
if (CUSTOM_DIR && fs.existsSync(CUSTOM_DIR)) {
  for (const fn of fs.readdirSync(CUSTOM_DIR).sort()) {
    if (!fn.endsWith('.md') || seen.has(fn.toLowerCase())) continue;
    const full = path.join(CUSTOM_DIR, fn);
    if (!fs.lstatSync(full).isFile()) continue;
    seen.add(fn.toLowerCase());
    jobs.push({
      rank: 999,
      week: 'custom',
      isMock: false,
      file: fn,
      full,
      dir: CUSTOM_DIR,
      isCustom: true,
    });
  }
}

jobs.sort((a, b) => a.rank - b.rank || a.file.localeCompare(b.file));
let filteredJobs = ONLY_PATTERN ? jobs.filter((j) => j.file.toLowerCase().includes(ONLY_PATTERN) || String(j.rank) === ONLY_PATTERN) : jobs;
if (LIMIT > 0) filteredJobs = filteredJobs.slice(0, LIMIT);

// --- Deterministic Pre-Audit & Plan ---
const preAudit = [];
let legacyOverlayCount = 0;
let missingOverlayCount = 0;
let v3OverlayCount = 0;
let detIssueCount = 0;

for (const job of filteredJobs) {
  const md = fs.readFileSync(job.full, 'utf8');
  const det = validateCaseMd(job.file, md, null, md);
  const ovPath = findExistingOverlay(job.file);
  const ov = readOverlaySafe(ovPath);
  const isV3 = Boolean(ov && (ov.version === 3 || ov.character || ov.agenda));
  if (!ov) missingOverlayCount++;
  else if (isV3) v3OverlayCount++;
  else legacyOverlayCount++;
  if (!det.ok) detIssueCount++;
  preAudit.push({
    rank: job.rank,
    file: job.file,
    mock: job.isMock,
    detOk: det.ok,
    detErrors: job.isMock ? det.errors.map(() => 'redacted_mock_issue') : det.errors,
    overlayStatus: !ov ? 'missing' : isV3 ? 'v3' : 'legacy',
  });
}

const n = filteredJobs.length;
const estAuditUsd = estimateTokenUsd(AUDIT_MODEL, n * 2800, n * 400);
const estRepairUsd = estimateTokenUsd(AUDIT_MODEL, Math.max(5, detIssueCount + 15) * 3500, Math.max(5, detIssueCount + 15) * 3500);
const estOverlayUsd = estimateTokenUsd(AUDIT_MODEL, n * 1800, n * 550);
const estSmokeUsd = estimateTokenUsd(SMOKE_MODEL, n * 2 * 2600, n * 2 * 180);
const estTotalUsd = Number((estAuditUsd + estRepairUsd + estOverlayUsd + estSmokeUsd).toFixed(2));
const estTotalGbp = Number((estTotalUsd * 0.79).toFixed(2));

fs.mkdirSync(OUT_DIR, { recursive: true });
saveJson(path.join(OUT_DIR, 'queue.json'), {
  createdAt: now(),
  auditModel: AUDIT_MODEL,
  smokeModel: SMOKE_MODEL,
  workerCount: 1,
  maxUsd: MAX_USD,
  totalActiveCases: n,
  trainingCases: filteredJobs.filter((j) => !j.isMock).length,
  mockCases: filteredJobs.filter((j) => j.isMock).length,
  overlays: { v3: v3OverlayCount, legacy: legacyOverlayCount, missing: missingOverlayCount },
  deterministicIssuesFound: detIssueCount,
  estimatedUsd: estTotalUsd,
  estimatedGbp: estTotalGbp,
  preAudit,
});

log(
  `PLAN: ${n} active cases (${filteredJobs.filter((j) => !j.isMock).length} training + ${filteredJobs.filter((j) => j.isMock).length} reserved mocks). Overlays: v3=${v3OverlayCount}, legacy=${legacyOverlayCount}, missing=${missingOverlayCount}. Deterministic MD issues=${detIssueCount}.`,
);
log(`ESTIMATE (1 worker, ${AUDIT_MODEL} + ${SMOKE_MODEL}): ~$${estTotalUsd.toFixed(2)} (~£${estTotalGbp.toFixed(2)}), hard cap $${MAX_USD.toFixed(2)}.`);
for (const item of preAudit.filter((x) => !x.detOk)) {
  log(`  PRE-AUDIT ISSUE #${item.rank} ${item.file}: ${item.detErrors.join('; ')}`);
}

if (PLAN_ONLY) {
  process.exit(0);
}

// --- Load State & Vertex SA ---
const sa = loadVertexServiceAccountOnly();
const actorBasePrompt = fs.readFileSync(ACTOR_PROMPT_PATH, 'utf8');

let state = {
  startedAt: now(),
  updatedAt: now(),
  project: sa.project_id,
  auditModel: AUDIT_MODEL,
  smokeModel: SMOKE_MODEL,
  totalUsd: 0,
  items: {},
};
if (fs.existsSync(STATE_PATH)) {
  try {
    const prev = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (prev && typeof prev === 'object' && prev.items) {
      state = { ...state, ...prev, project: sa.project_id };
    }
  } catch {}
}

function writeReports() {
  state.updatedAt = now();
  saveJson(STATE_PATH, state);

  const entries = filteredJobs.map((j) => state.items[j.file] || { rank: j.rank, file: j.file, mock: j.isMock, status: 'pending' });
  const counts = {
    total: entries.length,
    passed: entries.filter((e) => e.status === 'passed').length,
    needsReview: entries.filter((e) => e.status === 'needs_review').length,
    failed: entries.filter((e) => e.status === 'failed').length,
    pending: entries.filter((e) => e.status === 'pending').length,
    mdRepaired: entries.filter((e) => e.repairedMd).length,
    v3Upgraded: entries.filter((e) => e.overlayVersion === 3).length,
    smokePassed: entries.filter((e) => e.smokePass).length,
  };

  const report = {
    updatedAt: state.updatedAt,
    project: state.project,
    totalUsd: Number(state.totalUsd.toFixed(4)),
    totalGbpEst: Number((state.totalUsd * 0.79).toFixed(4)),
    counts,
    needsReview: entries.filter((e) => e.status === 'needs_review' || e.status === 'failed'),
    repairedCases: entries.filter((e) => e.repairedMd),
  };
  saveJson(REPORT_JSON_PATH, report);

  const mdLines = [
    '# SCA Studio — Active Case Audit Report',
    '',
    `- **Updated:** ${report.updatedAt}`,
    `- **Progress:** ${counts.passed + counts.needsReview + counts.failed}/${counts.total} (Passed: ${counts.passed}, Needs Review: ${counts.needsReview}, Failed: ${counts.failed}, Pending: ${counts.pending})`,
    `- **Markdown Repaired:** ${counts.mdRepaired}`,
    `- **v3 Overlays Verified:** ${counts.v3Upgraded}/${counts.total}`,
    `- **2-Turn Smoke Test Passed:** ${counts.smokePassed}/${counts.total}`,
    `- **GCP Credit Spend:** $${report.totalUsd.toFixed(3)} (~£${report.totalGbpEst.toFixed(3)})`,
    '',
    '## Needs Review / Failed',
    ...(report.needsReview.length
      ? report.needsReview.map((e) => `- #${e.rank} \`${e.file}\`${e.mock ? ' (MOCK)' : ''} — ${e.status}: ${(e.notes || []).join('; ')}`)
      : ['- None']),
    '',
    '## Repaired Markdown Cases',
    ...(report.repairedCases.length
      ? report.repairedCases.map((e) => `- #${e.rank} \`${e.file}\`${e.mock ? ' (MOCK — details redacted)' : ''}: ${(e.issueCategories || []).join(', ')}`)
      : ['- None']),
    '',
  ];
  saveAtomic(REPORT_MD_PATH, mdLines.join('\n'));
}

log(`START: Vertex project=${sa.project_id}, 1 worker, maxUsd=$${MAX_USD.toFixed(2)}`);
writeReports();

let processedThisRun = 0;
for (let idx = 0; idx < filteredJobs.length; idx++) {
  const job = filteredJobs[idx];
  if (fs.existsSync(PAUSE_PATH)) {
    log(`PAUSED: ${PAUSE_PATH} detected. Stopping cleanly.`);
    break;
  }
  if (state.totalUsd >= MAX_USD) {
    log(`STOP: Spend cap reached ($${state.totalUsd.toFixed(3)} >= $${MAX_USD.toFixed(2)}).`);
    break;
  }

  let md = fs.readFileSync(job.full, 'utf8');
  const currentSha = sha256(md);
  const existingOv = readOverlaySafe(findExistingOverlay(job.file));
  const prev = state.items[job.file];
  if (!FORCE && prev?.status === 'passed' && prev.sha === currentSha && existingOv?.version === 3) {
    continue;
  }

  let caseUsd = 0;
  let repairedMd = false;
  let overlayVersion = existingOv?.version || 1;
  let smokePass = false;
  const notes = [];
  const issueCategories = [];

  try {
    // 1. Deterministic check
    let det = validateCaseMd(job.file, md, null, md);
    const origParsed = det.parsed;
    const origRaw = md;

    // 2. Vertex AI Deep Audit
    const auditInput = [
      `FILE: ${job.file}`,
      `MODALITY: ${origParsed?.modality || 'unknown'}`,
      `PARSED CALLER: name=${origParsed?.callerName || ''}, gender=${origParsed?.gender || ''}, voice=${origParsed?.voice || ''}`,
      `DETERMINISTIC ERRORS (${det.errors.length}): ${det.errors.length ? det.errors.join(' | ') : 'None'}`,
      '',
      'CASE MARKDOWN:',
      md,
    ].join('\n');

    const auditRes = await callVertex(
      sa,
      AUDIT_MODEL,
      AUDIT_SYSTEM_PROMPT,
      [{ role: 'user', parts: [{ text: auditInput }] }],
      { temperature: 0.15, maxOutputTokens: 1600, thinkingLevel: 'LOW', json: true, allowFallback: true },
    );
    caseUsd += auditRes.usd;

    let auditJson = {};
    try {
      auditJson = extractLooseJson(auditRes.text) || {};
    } catch {
      auditJson = { needsMdRepair: false, issues: [] };
    }
    const aiIssues = Array.isArray(auditJson.issues) ? auditJson.issues : [];
    for (const iss of aiIssues) {
      if (iss?.category) issueCategories.push(String(iss.category));
    }
    const hasMajorAiIssue = aiIssues.some((i) => ['critical', 'major'].includes(String(i?.severity || '').toLowerCase()));
    const needsRepair = !det.ok || (Boolean(auditJson.needsMdRepair) && hasMajorAiIssue);

    // 3. Surgical MD Repair (only when needed)
    if (needsRepair) {
      let repairSuccess = false;
      let lastErrors = det.errors;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const repairUser = [
          `FILE: ${job.file}`,
          `DETERMINISTIC ERRORS TO FIX: ${lastErrors.length ? lastErrors.join(' | ') : 'None'}`,
          `AUDIT REPAIR INSTRUCTIONS: ${String(auditJson.repairInstructions || '').trim() || 'Fix listed issues surgically.'}`,
          `ISSUES: ${JSON.stringify(aiIssues)}`,
          '',
          'ORIGINAL CASE MARKDOWN:',
          md,
        ].join('\n');

        const repRes = await callVertex(
          sa,
          AUDIT_MODEL,
          REPAIR_SYSTEM_PROMPT,
          [{ role: 'user', parts: [{ text: repairUser }] }],
          { temperature: 0.2, maxOutputTokens: 16384, thinkingLevel: 'LOW', allowFallback: true },
        );
        caseUsd += repRes.usd;

        const candidateMd = unwrapMarkdown(repRes.text);
        const recheck = validateCaseMd(job.file, candidateMd, origParsed, origRaw);
        if (recheck.ok) {
          backupOnce(job.full, BACKUP_CASES_DIR, job.file);
          saveAtomic(job.full, candidateMd);
          try {
            const t = new Date();
            fs.utimesSync(CASES_DIR, t, t);
          } catch {}
          md = candidateMd;
          det = recheck;
          repairedMd = true;
          repairSuccess = true;
          break;
        }
        lastErrors = recheck.errors;
      }
      if (!repairSuccess) {
        notes.push(job.isMock ? 'md_repair_validation_failed' : `md_repair_failed: ${lastErrors.join('; ')}`);
      }
    }

    const parsed = det.parsed || parseCaseMarkdown(md, job.file, 1, job.isCustom);

    // 4. Fresh v3 Persona Overlay Generation & Validation
    let cleanOverlay = null;
    let ovErrors = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const ovUser = [
        `CASE: ${parsed.title}`,
        `MODALITY: ${parsed.modality}`,
        `PARSED CALLER: ${parsed.callerName || 'Unknown'} (gender: ${parsed.gender === 'm' ? 'male' : 'female'})`,
        ovErrors.length ? `PREVIOUS VALIDATION ERRORS TO FIX: ${ovErrors.join(' | ')}` : '',
        '',
        'ACTOR BRIEF:',
        parsed.actor,
      ]
        .filter(Boolean)
        .join('\n');

      const ovRes = await callVertex(
        sa,
        AUDIT_MODEL,
        OVERLAY_SYSTEM_PROMPT,
        [{ role: 'user', parts: [{ text: ovUser }] }],
        { temperature: 0.2, maxOutputTokens: 4096, thinkingLevel: 'LOW', json: true, allowFallback: true },
      );
      caseUsd += ovRes.usd;

      let rawOv;
      try {
        rawOv = extractLooseJson(ovRes.text) || {};
      } catch (jsonErr) {
        ovErrors = [`Invalid JSON returned (${jsonErr.message}); return strict valid JSON only.`];
        continue;
      }
      const strList = (arr, max = 6) =>
        Array.isArray(arr) ? arr.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max) : [];
      const ch = rawOv.character && typeof rawOv.character === 'object' ? rawOv.character : {};
      const ag = rawOv.agenda && typeof rawOv.agenda === 'object' ? rawOv.agenda : {};
      const eb =
        rawOv.emotionalBehaviour && typeof rawOv.emotionalBehaviour === 'object' && !Array.isArray(rawOv.emotionalBehaviour)
          ? Object.fromEntries(
              Object.entries(rawOv.emotionalBehaviour)
                .map(([k, v]) => [String(k).trim(), String(v || '').trim()])
                .filter(([k, v]) => k && v)
                .slice(0, 8),
            )
          : {};
      const disc = rawOv.disclosure && typeof rawOv.disclosure === 'object' ? rawOv.disclosure : {};
      const candidateOv = {
        file: job.file,
        version: 3,
        generatedAt: now(),
        model: ovRes.model,
        voiceTone: String(ch.baselineEmotion || rawOv.voiceTone || '').trim(),
        character: {
          baselineEmotion: String(ch.baselineEmotion || '').trim(),
          communicationStyle: String(ch.communicationStyle || '').trim(),
          healthLiteracy: String(ch.healthLiteracy || '').trim(),
          personalValues: strList(ch.personalValues, 5),
        },
        agenda: {
          reasonForCalling: String(ag.reasonForCalling || '').trim(),
          personalExplanation: String(ag.personalExplanation || '').trim(),
          desiredOutcome: String(ag.desiredOutcome || '').trim(),
          competingPriority: String(ag.competingPriority || '').trim(),
        },
        emotionalBehaviour: eb,
        disclosure: {
          onRelevantQuestioning: strList(disc.onRelevantQuestioning, 8),
          onRelevantDevelopment: Array.isArray(disc.onRelevantDevelopment)
            ? disc.onRelevantDevelopment
                .map((x) => ({ trigger: String(x?.trigger || '').trim(), concern: String(x?.concern || '').trim() }))
                .filter((x) => x.trigger && x.concern)
                .slice(0, 5)
            : [],
        },
        decisions: Array.isArray(rawOv.decisions)
          ? rawOv.decisions
              .map((x) => ({
                proposal: String(x?.proposal || '').trim(),
                initialPosition: String(x?.initialPosition || '').trim(),
                preferredAlternative: String(x?.preferredAlternative || '').trim(),
                requiredConditions: strList(x?.requiredConditions, 4),
              }))
              .filter((x) => x.proposal)
              .slice(0, 4)
          : [],
        naturalCues: strList(rawOv.naturalCues, 6),
        questionThemes: strList(rawOv.questionThemes, 6),
      };

      const vCheck = validateV3Overlay(candidateOv, parsed);
      if (vCheck.ok) {
        cleanOverlay = candidateOv;
        break;
      }
      ovErrors = vCheck.errors;
    }

    if (cleanOverlay) {
      const prevOvPath = findExistingOverlay(job.file);
      if (prevOvPath) backupOnce(prevOvPath, BACKUP_PERSONA_DIR, path.basename(prevOvPath));
      const targetOvPath = path.join(PERSONA_DIR, assetKey(job.file));
      saveJson(targetOvPath, cleanOverlay);
      overlayVersion = 3;
    } else {
      notes.push(job.isMock ? 'overlay_validation_failed' : `overlay_failed: ${ovErrors.join('; ')}`);
    }

    // 5. 2-Turn Roleplay Smoke Test (gemini-3.8-flash)
    const activeOverlay = cleanOverlay || existingOv;
    const smokeSys = buildSmokeSystemPrompt(actorBasePrompt, parsed, activeOverlay);
    let smokeIssues = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const gp1 = "Hello, I'm Dr Patel, one of the GPs at the surgery. Thanks for speaking with me today — how can I help?";
      const s1 = await callVertex(
        sa,
        SMOKE_MODEL,
        smokeSys,
        [{ role: 'user', parts: [{ text: gp1 }] }],
        { temperature: 0.7, maxOutputTokens: 400, thinkingBudget: 0, allowFallback: false },
      );
      caseUsd += s1.usd;

      const gp2 = "That sounds really tough, I completely understand why you're worried about this.";
      const s2 = await callVertex(
        sa,
        SMOKE_MODEL,
        smokeSys,
        [
          { role: 'user', parts: [{ text: gp1 }] },
          { role: 'model', parts: [{ text: s1.text }] },
          { role: 'user', parts: [{ text: gp2 }] },
        ],
        { temperature: 0.7, maxOutputTokens: 400, thinkingBudget: 0, allowFallback: false },
      );
      caseUsd += s2.usd;

      const sCheck = validateSmokeReplies(s1.text, s2.text, parsed);
      if (sCheck.ok) {
        smokePass = true;
        smokeIssues = [];
        break;
      }
      smokeIssues = sCheck.issues;
    }
    if (!smokePass) {
      notes.push(job.isMock ? 'smoke_test_warning' : `smoke: ${smokeIssues.join('; ')}`);
    }

    state.totalUsd += caseUsd;
    const status = notes.length === 0 && overlayVersion === 3 && smokePass ? 'passed' : 'needs_review';
    state.items[job.file] = {
      rank: job.rank,
      file: job.file,
      mock: job.isMock,
      sha: sha256(md),
      status,
      repairedMd,
      overlayVersion,
      smokePass,
      issueCategories: [...new Set(issueCategories)],
      notes,
      usd: Number(caseUsd.toFixed(4)),
      updatedAt: now(),
    };
    writeReports();

    log(
      `[${idx + 1}/${filteredJobs.length}] #${job.rank} ${job.file}${job.isMock ? ' [MOCK]' : ''} status=${status} md=${repairedMd ? 'repaired' : 'ok'} ov=v${overlayVersion} smoke=${smokePass ? 'pass' : 'warn'} cost=$${caseUsd.toFixed(4)} total=$${state.totalUsd.toFixed(3)}`,
    );
  } catch (e) {
    state.totalUsd += caseUsd;
    state.items[job.file] = {
      rank: job.rank,
      file: job.file,
      mock: job.isMock,
      sha: currentSha,
      status: 'failed',
      repairedMd,
      overlayVersion,
      smokePass,
      issueCategories: [...new Set(issueCategories)],
      notes: [job.isMock ? 'error_redacted' : String(e.message || e).slice(0, 220)],
      usd: Number(caseUsd.toFixed(4)),
      updatedAt: now(),
    };
    writeReports();
    log(`[${idx + 1}/${filteredJobs.length}] #${job.rank} ${job.file} FAILED: ${String(e.message || e).slice(0, 180)}`);
  }

  processedThisRun++;
  await sleep(600);
}

writeReports();
log(`DONE: processed=${processedThisRun}, totalUsd=$${state.totalUsd.toFixed(3)} (~£${(state.totalUsd * 0.79).toFixed(3)})`);
