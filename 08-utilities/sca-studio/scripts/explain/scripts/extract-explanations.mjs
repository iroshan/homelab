#!/usr/bin/env node
// Server-side 1-worker GCP Vertex Gemini Flash extractor for SCA Studio's Explanation Tutor.
// - Strictly 1 worker (sequential loop, never parallel fan-out)
// - Strictly excludes all 12 reserved mock stations (matchStudyPlan(file)?.mock)
// - Resumable per-case atomic checkpoints, PAUSE file support, and hard USD spend cap
// - Offline zero-cost --plan mode for exact case count, mock exclusion verification, and cost estimate

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { matchStudyPlan } from '../studio/study-plan.mjs';
import { parseExplanationMarkdown, normalizeExplainKey } from '../studio/explain-drill.mjs';
import { extractLooseJson, clipText } from '../studio/ai-coach.mjs';
import { loadVertexServiceAccountOnly, getVertexToken } from './vertex-account.mjs';

process.umask(0o077);

function argValue(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const PLAN_ONLY = process.argv.includes('--plan');
const MODEL = argValue('--model', 'gemini-3.8-flash');
const MAX_USD = Number(argValue('--max-usd', '10'));
const CASES_DIR = argValue('--cases-dir', '/cases');
const CUSTOM_DIR = argValue('--custom-dir', '/custom');
const CURATED_PATH = argValue('--curated', '/worker/studio/explanations-bank.md');
const OUT_DIR = argValue('--out-dir', '/extract');
const PUBLISH_PATH = argValue('--publish-path', '');

const now = () => new Date().toISOString();
const hash = s => createHash('sha256').update(s).digest('hex');
const read = p => fs.readFileSync(p, 'utf8');
const log = s => console.log(now(), s);

function saveJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function saveText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, filePath);
}

function estimateTokenUsd(model, inputTokens, outputTokens) {
  const m = String(model || '').toLowerCase();
  const rates = m.includes('3.8-flash') ? [0.75, 3.75] : [0.30, 2.50];
  return (inputTokens * rates[0] + outputTokens * rates[1]) / 1e6;
}

// 1. Scan case directories & strictly exclude reserved mock stations
const jobs = [];
const excludedMocks = [];
const seenFiles = new Set();

for (const dir of [CASES_DIR, CUSTOM_DIR]) {
  if (!dir || !fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.md')) continue;
    const key = file.toLowerCase();
    if (seenFiles.has(key)) continue;
    const full = path.join(dir, file);
    if (!fs.lstatSync(full).isFile()) continue;
    seenFiles.add(key);

    const plan = matchStudyPlan(file);
    if (plan?.mock) {
      excludedMocks.push({ file, rank: plan.rank, mockOrder: plan.mockOrder });
      continue;
    }
    jobs.push({
      file,
      rank: plan?.rank || null,
      path: full,
      sha: hash(read(full)),
    });
  }
}

jobs.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || a.file.localeCompare(b.file));

// Hard safety assertion: zero mock files may ever enter the extraction queue
const leakedMocks = jobs.filter(j => matchStudyPlan(j.file)?.mock);
if (leakedMocks.length) {
  throw Error(`Mock isolation violation: ${leakedMocks.map(j => j.file).join(', ')}`);
}

const curatedCards = fs.existsSync(CURATED_PATH)
  ? parseExplanationMarkdown(read(CURATED_PATH), 'curated')
  : [];

const estPass1Usd = estimateTokenUsd(MODEL, jobs.length * 2200, jobs.length * 360);
const estPass2Usd = estimateTokenUsd(MODEL, 18 * 18000, 18 * 4500);
const estTotalUsd = Number((estPass1Usd + estPass2Usd).toFixed(2));
const estTotalGbp = Number((estTotalUsd * 0.79).toFixed(2));

fs.mkdirSync(OUT_DIR, { recursive: true });
saveJson(path.join(OUT_DIR, 'queue.json'), {
  createdAt: now(),
  model: MODEL,
  workerCount: 1,
  maxUsd: MAX_USD,
  eligibleCases: jobs.length,
  excludedMocks: excludedMocks.length,
  curatedGoldCount: curatedCards.length,
  estimatedUsd: estTotalUsd,
  estimatedGbp: estTotalGbp,
  jobs: jobs.map(j => ({ file: j.file, rank: j.rank, sha: j.sha })),
});

log(`PLAN: ${jobs.length} non-mock cases eligible (${excludedMocks.length} reserved mocks strictly excluded), ${curatedCards.length} curated gold entries.`);
log(`ESTIMATE (${MODEL}, 1 worker): ~$${estTotalUsd.toFixed(2)} (~£${estTotalGbp.toFixed(2)}), hard cap $${MAX_USD.toFixed(2)}.`);

if (PLAN_ONLY) {
  log('Dry-run --plan complete. Zero network calls made.');
  process.exit(0);
}

// 2. Live 1-worker Vertex AI execution (GCP Service Account only)
const sa = loadVertexServiceAccountOnly();
const endpoint = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/locations/global/publishers/google/models/${encodeURIComponent(MODEL)}:generateContent`;

const meterPath = path.join(OUT_DIR, 'meter.json');
let spendUsd = fs.existsSync(meterPath) ? Number(JSON.parse(read(meterPath)).usd || 0) : 0;
function recordSpend(usd) {
  spendUsd = Number(usd.toFixed(6));
  saveJson(meterPath, { usd: spendUsd, gbp: Number((spendUsd * 0.79).toFixed(4)), model: MODEL, updatedAt: now() });
}

function writeProgress(state, extra = {}) {
  saveJson(path.join(OUT_DIR, 'progress.json'), {
    state,
    model: MODEL,
    workerCount: 1,
    eligibleCases: jobs.length,
    excludedMocks: excludedMocks.length,
    estimatedUsdSpent: spendUsd,
    maxUsd: MAX_USD,
    updatedAt: now(),
    ...extra,
  });
}

async function callVertexJson(systemText, userText, maxOutputTokens = 1200) {
  for (let attempt = 0; attempt < 7; attempt++) {
    if (fs.existsSync(path.join(OUT_DIR, 'PAUSE'))) {
      writeProgress('paused');
      log('PAUSE file detected — halting cleanly.');
      process.exit(0);
    }
    if (spendUsd >= MAX_USD) {
      writeProgress('spend_cap_reached');
      log(`Hard spend cap ($${MAX_USD}) reached — halting cleanly.`);
      process.exit(0);
    }
    try {
      const token = await getVertexToken(sa);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents: [{ role: 'user', parts: [{ text: userText }] }],
          generationConfig: {
            maxOutputTokens,
            responseMimeType: 'application/json',
            temperature: 0.2,
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        }),
        signal: AbortSignal.timeout(90000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw Object.assign(Error(`Vertex HTTP ${res.status}: ${clipText(errBody, 200)}`), { status: res.status });
      }
      const data = await res.json();
      const usage = data.usageMetadata || {};
      const callUsd = estimateTokenUsd(MODEL, usage.promptTokenCount || 2000, (usage.candidatesTokenCount || 400) + (usage.thoughtsTokenCount || 0));
      recordSpend(spendUsd + callUsd);
      const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
      return extractLooseJson(text);
    } catch (e) {
      log(`Attempt ${attempt + 1} error: ${e.message}`);
      if (e.status && e.status < 500 && ![408, 429].includes(e.status)) throw e;
      if (attempt === 6) throw e;
      await sleep(Math.min(300000, 5000 * 2 ** attempt) + Math.random() * 2000);
    }
  }
}

const PASS1_SYSTEM = [
  'You are a UK MRCGP SCA examiner extracting reusable, plain-English patient explanations from a fictional GP consultation case.',
  'Extract 1 to 3 high-yield, generalisable clinical explanations, investigation explanations, medication counselling points, or consulting techniques from this case.',
  'STRICT RULES:',
  '- NO patient names or case-specific identifiers — make every explanation reusable for any UK GP consultation.',
  '- Use crisp, jargon-free British English suitable for a 30–45 second spoken explanation.',
  '- Return ONLY valid JSON: {"items":[{"category":"Cardiology & Vascular|Respiratory|ENT, Eyes & Neurology|Gastroenterology|Renal & Urology|Endocrinology, Metabolic & Diabetes|Musculoskeletal & Rheumatology|Women\'s Health & Obstetrics|Mental Health, Neurology & Fatigue|Dermatology & Hair|Paediatrics|Genetics|Haematology & Oncology Screening|Sexual Health|Palliative & End of Life|Communication & Consulting Skills","title":"short canonical topic","kind":"explanation|technique","explanation":"1-3 plain-English sentences","managementLine":"1 crisp management/reassurance/red-flag sentence","exactPhrases":["natural UK GP sentence 1","natural UK GP sentence 2"],"patientCue":"1-2 sentence realistic UK patient opening question","pushbackCue":"1 sentence realistic follow-up pushback"}]}',
].join('\n');

// Pass 1: Sequential 1-worker extraction with per-case checkpoints
const pass1Dir = path.join(OUT_DIR, 'pass1');
fs.mkdirSync(pass1Dir, { recursive: true });
const rawItems = [];

for (let i = 0; i < jobs.length; i++) {
  const job = jobs[i];
  const ckpt = path.join(pass1Dir, String(i + 1).padStart(4, '0') + '.json');
  let parsed;
  if (fs.existsSync(ckpt)) {
    parsed = JSON.parse(read(ckpt));
  } else {
    writeProgress('pass1_running', { completedCases: i, currentFile: job.file });
    const body = read(job.path);
    const res = await callVertexJson(PASS1_SYSTEM, clipText(body, 9000), 1000);
    parsed = {
      file: job.file,
      rank: job.rank,
      extractedAt: now(),
      items: Array.isArray(res?.items) ? res.items : [],
    };
    saveJson(ckpt, parsed);
    await sleep(250);
  }
  for (const item of parsed.items || []) {
    if (item && item.title && item.explanation) rawItems.push(item);
  }
}

log(`Pass 1 complete: ${rawItems.length} raw explanation items from ${jobs.length} cases.`);

// Pass 2: Specialty-by-specialty deduplication (preserving curated gold entries)
const curatedKeys = new Set(curatedCards.map(c => normalizeExplainKey(c.title)));
const byCategory = new Map();
for (const item of rawItems) {
  const cat = clipText(item.category || 'Communication & Consulting Skills', 80);
  if (!byCategory.has(cat)) byCategory.set(cat, []);
  byCategory.get(cat).push(item);
}

const pass2Dir = path.join(OUT_DIR, 'pass2');
fs.mkdirSync(pass2Dir, { recursive: true });
const PASS2_SYSTEM = [
  'You are a UK MRCGP SCA editor deduplicating raw extracted patient explanations within one clinical specialty.',
  'Merge duplicates and near-duplicates into crisp, canonical, non-redundant entries (aim for the best 8–25 distinct topics in this specialty).',
  'Exclude any topic whose title matches the already-curated gold list provided below.',
  'Keep explanations jargon-free, UK NHS-accurate, and 1–3 sentences.',
  'Return ONLY valid JSON: {"items":[{"title":"...","kind":"explanation|technique","explanation":"...","managementLine":"...","exactPhrases":["...","..."],"patientCue":"...","pushbackCue":"..."}]}',
].join('\n');

const canonicalByCategory = new Map();
let catIdx = 0;
for (const [cat, items] of byCategory.entries()) {
  catIdx++;
  const slug = normalizeExplainKey(cat) || `cat-${catIdx}`;
  const ckpt = path.join(pass2Dir, `${slug}.json`);
  let merged;
  if (fs.existsSync(ckpt)) {
    merged = JSON.parse(read(ckpt));
  } else {
    writeProgress('pass2_running', { completedCases: jobs.length, currentCategory: cat, categoryIndex: catIdx, totalCategories: byCategory.size });
    const compact = items.slice(0, 120).map(x => ({
      title: clipText(x.title, 80),
      kind: x.kind === 'technique' ? 'technique' : 'explanation',
      explanation: clipText(x.explanation, 280),
      managementLine: clipText(x.managementLine, 160),
      exactPhrases: (Array.isArray(x.exactPhrases) ? x.exactPhrases : []).slice(0, 2).map(p => clipText(p, 160)),
      patientCue: clipText(x.patientCue, 160),
      pushbackCue: clipText(x.pushbackCue, 140),
    }));
    const curatedInCat = curatedCards.filter(c => c.category === cat).map(c => c.title);
    const userMsg = [
      `SPECIALTY: ${cat}`,
      `ALREADY CURATED GOLD TITLES (skip these): ${curatedInCat.join(', ') || 'None'}`,
      '',
      `RAW EXTRACTED ITEMS (${compact.length}):`,
      JSON.stringify(compact),
    ].join('\n');
    const res = await callVertexJson(PASS2_SYSTEM, userMsg, 3200);
    merged = {
      category: cat,
      mergedAt: now(),
      items: (Array.isArray(res?.items) ? res.items : []).filter(x => x?.title && x?.explanation && !curatedKeys.has(normalizeExplainKey(x.title))),
    };
    saveJson(ckpt, merged);
    await sleep(300);
  }
  canonicalByCategory.set(cat, merged.items || []);
}

// Render final Markdown bank in exact parseExplanationMarkdown format
const mdLines = [
  '# SCA — Generated Case-Bank Explanations',
  `*Extracted from ${jobs.length} non-mock SCA Studio cases using ${MODEL} (1 worker). Reserved mocks strictly excluded. Generated ${now().slice(0, 10)}.*`,
  '',
];

let totalGenerated = 0;
for (const [cat, items] of canonicalByCategory.entries()) {
  if (!items.length) continue;
  mdLines.push('---', '', `## ${cat}`, '');
  for (const item of items) {
    totalGenerated++;
    mdLines.push(`### ${clipText(item.title, 120)}`);
    const label = item.kind === 'technique' ? 'Technique' : 'Explanation';
    mdLines.push(`- **${label}:** ${clipText(item.explanation, 700)}`);
    if (item.managementLine) mdLines.push(`- **Management/red-flag line:** ${clipText(item.managementLine, 350)}`);
    const phrases = (Array.isArray(item.exactPhrases) ? item.exactPhrases : []).map(p => `"${String(p).replace(/"/g, "'").trim()}"`).filter(p => p.length > 2);
    if (phrases.length) mdLines.push(`- **Exact phrases:** ${phrases.join(' ')}`);
    if (item.patientCue) mdLines.push(`- **Patient cue:** "${String(item.patientCue).replace(/"/g, "'").trim()}"`);
    if (item.pushbackCue) mdLines.push(`- **Pushback cue:** "${String(item.pushbackCue).replace(/"/g, "'").trim()}"`);
    mdLines.push('');
  }
}

const outMd = path.join(OUT_DIR, 'explanations-generated.md');
saveText(outMd, mdLines.join('\n') + '\n');
if (PUBLISH_PATH) {
  saveText(PUBLISH_PATH, mdLines.join('\n') + '\n');
}

writeProgress('complete', {
  completedCases: jobs.length,
  rawItems: rawItems.length,
  generatedTopics: totalGenerated,
  outputFile: outMd,
});
log(`COMPLETE: ${totalGenerated} deduplicated topics written to ${outMd}. Total spend ~$${spendUsd.toFixed(3)}.`);
