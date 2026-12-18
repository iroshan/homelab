/** Local, network-free case review. Inputs are mounted read-only. Reports identify
 * stations by study rank or hash and contain no patient dialogue or mock titles.
 * Every run has a new output directory. Nothing here publishes a proposal. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { STUDY_PLAN_ENTRIES, matchStudyPlan } from '../studio/study-plan.mjs';
import { protection, updateSource } from '../studio/clinical.mjs';
import { overlayKind, validateCaseMd, validateV3Overlay } from './case-validation.mjs';
import { deriveOutcome, findOverlayFile } from './audit-state.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');
const read = (file) => fs.readFileSync(file, 'utf8');
const files = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .map((e) => e.name)
        .sort()
    : [];
const summary = {};
const records = [];
const ranks = new Set();
// Reviewed layout for this exact custom source only. Never infer the consultation
// channel or invent missing history. Refuse the recipe if its input changes.
const custom85 = '1b64a3bb3d262153e71545fdd906959f99b4f968047a05c9ab09fec073a4d4b1';
function organise85(source) {
  const notes = source.match(
    /^### Medical Notes & Reason for Consultation[\s\S]*?(?=^### Medical History)/m,
  )?.[0];
  if (!notes) throw Error('Record boundaries missing');
  return source
    .replace(notes, '')
    .replace('### Medical History', '### Past Medical History')
    .replace('### Existing record', '')
    .replace(' Calcipotriol with', '\n\n### Medication History\n\n- Calcipotriol with')
    .replace(/(\n---\s*\n## 2\.)/m, '\n' + notes + '$1')
    .replace('### Your Skin Now', '### Open History')
    .replace('### What You Actually Use', '### History if Asked\n\n#### What You Actually Use')
    .replace('### Impact, Mood and Joints', '#### Impact, Mood and Joints')
    .replace('### Expectations and How to Respond', '### Ideas, Concerns and Expectations')
    .replace(
      '- You want a referral to a specialist and “something stronger, tablets”. You think creams are pointless. If the doctor',
      'Ideas\n\n- You think creams are pointless.\n\nConcerns\n\n- The leaflet warned about thinning the skin.\n\nExpectations\n\n- You want a referral to a specialist and “something stronger, tablets”.\n\nHow to React:\n\n- If the doctor',
    )
    .replace(' and the leaflet warned about thinning the skin.', '.');
}

// Compare the multiset of prose words within each section after moving headings.
function prose(s) {
  return (
    s
      .replace(
        ' and the leaflet warned about thinning the skin.',
        '. The leaflet warned about thinning the skin.',
      )
      .replace(/^#{2,} .*$/gm, '')
      .replace(/^(Ideas|Concerns|Expectations|How to React:)$/gm, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || []
  )
    .sort()
    .join(' ');
}
// Prior worker outcomes are historical evidence, never a current pass.
const historyFile = '/previous/state.json';
let previous = {};
let historyProblem = '';
try {
  if (fs.existsSync(historyFile)) {
    const parsed = JSON.parse(read(historyFile));
    if (!parsed?.items || typeof parsed.items !== 'object' || Array.isArray(parsed.items)) {
      throw Error('Invalid previous state shape');
    }
    previous = parsed.items;
  }
} catch {
  historyProblem = 'previous state unreadable';
}
const output = fs.mkdtempSync('/results/run-');
function record(row) {
  records.push(row);
  for (const issue of new Set(row.issues)) summary[issue] = (summary[issue] || 0) + 1;
}
function classify(msg) {
  if (msg.startsWith('Protected field')) return msg;
  if (msg.startsWith('Domain ')) return msg;
  if (msg === 'unversioned v3 overlay') return 'unversioned v3 overlay';
  if (msg.includes('overlay') || msg.includes('persona')) {
    if (msg.includes('missing')) return 'missing persona overlay';
    return 'overlay needs review';
  }
  if (msg.includes('How to React')) return 'missing reaction heading';
  if (msg.includes('missing standalone')) return 'missing ICE heading';
  if (msg.includes('missing ###')) return 'missing actor heading';
  if (msg.includes('gender')) return 'check caller identity';
  if (msg.includes('Placeholder')) return 'possible placeholder';
  if (msg.includes('image') || msg.includes('Image')) return 'check image references';
  if (msg.includes('Numeric')) return 'numeric drift';
  if (msg.includes('Header missing')) return 'missing modality header';
  if (msg.includes('PMH') || msg.includes('required headings')) return 'brief headings';
  if (msg.includes('playable')) return 'not playable';
  if (msg.includes('Opening')) return 'missing opening';
  return 'other structural issue';
}
function inspect(dir, file) {
  const plan = matchStudyPlan(file);
  const id = hash(dir + '/' + file).slice(0, 16);
  let duplicateRank = false;
  if (plan) {
    if (ranks.has(plan.rank)) duplicateRank = true;
    else ranks.add(plan.rank);
  }
  const raw = read(path.join(dir, file));
  const row = {
    id,
    rank: plan?.rank ?? null,
    mock: !!plan?.mock,
    source: dir,
    sha: hash(raw),
    issues: [],
  };
  const issues = row.issues;
  if (duplicateRank) issues.push('duplicate study rank');
  const protectionInfo = protection(file, raw);
  const protectedCase = protectionInfo.protected;
  const effective = protectedCase && protectionInfo.hashMatches ? updateSource(raw, file) : raw;
  if (protectedCase && !protectionInfo.hashMatches) issues.push('clinical patch blocked');
  if (!row.mock && previous[file]) {
    const prior = previous[file];
    const outcome = deriveOutcome(prior, {
      isMock: false,
      rank: row.rank,
      protection: protectionInfo,
    });
    if (!['passed', 'skipped', 'pending'].includes(outcome.status)) {
      const failureStage = prior.failure?.stage || '';
      const failedDuringSmoke = /^smoke/.test(failureStage);
      const failedDuringOverlay = failureStage === 'overlay';
      const smokeFailed =
        prior.smokePass === false &&
        (prior.smoke !== undefined || failedDuringSmoke || !failureStage);
      const overlayRejected =
        (prior.overlayGenerated === false && (failedDuringOverlay || !failureStage)) ||
        (prior.overlayGenerated === true && prior.overlayVersion !== 3);
      row.previousReview = {
        status: outcome.status,
        ...(failureStage ? { failedAt: failureStage } : {}),
        ...(smokeFailed ? { smokeFailed: true } : {}),
        ...(overlayRejected ? { overlayRejected: true } : {}),
        ...(outcome.failure?.code ? { failure: outcome.failure.code } : {}),
      };
    }
  }
  const checked = validateCaseMd(file, effective);
  issues.push(...checked.errors.map(classify));
  const parsed = checked.parsed;
  if (!parsed) {
    issues.push('parse failed');
    return record(row);
  }
  const order = [...effective.matchAll(/^## ([1-5])\.\s+/gm)].map((m) => m[1]).join('');
  if (!['123', '1234', '12345'].includes(order)) issues.push('section order');
  const header = effective.split(/^## /m)[0];
  const declared = header.match(/\*\*Consultation:\*\*\s*(telephone|phone|video)/i)?.[1];
  if (declared && (/video/i.test(declared) ? 'video' : 'telephone') !== parsed.modality)
    issues.push('modality conflict');
  const ov = findOverlayFile('/persona-overlays', file);
  if (ov) {
    try {
      const persona = JSON.parse(read(ov));
      if (persona.file && persona.file !== file) issues.push('overlay file mismatch');
      const kind = overlayKind(persona);
      if (kind === 'unversioned-v3') issues.push('unversioned v3 overlay');
      if ((kind === 'v3' || kind === 'unversioned-v3') && !validateV3Overlay(persona, parsed).ok) {
        issues.push('invalid v3 overlay');
      }
      if (kind === 'unknown') issues.push('unknown overlay shape');
    } catch {
      issues.push('unreadable overlay');
    }
  } else issues.push('missing persona overlay');
  // Compare quarantined repairs to the actual runtime view including reviewed updates.
  const old = path.join('/quarantine/cases', file);
  if (dir === '/cases' && fs.existsSync(old) && hash(read(old)) !== row.sha) {
    const candidate = read(old);
    const comparison = validateCaseMd(file, candidate, parsed, effective);
    row.quarantine = [...new Set(comparison.errors.map(classify))];
    if (protectedCase) row.quarantine.push('would invalidate reviewed patch');
    if (parsed.brief !== comparison.parsed?.brief) row.quarantine.push('brief changed');
    if (parsed.actor !== comparison.parsed?.actor) row.quarantine.push('actor changed');
  }
  // Only propose unambiguous markup repairs. Require exactly the same clinical
  // words, scoring, caller, modality, numbers and references after parsing.
  let proposal = raw
    .replace(/^###\s+(Ideas|Concerns|Expectations)[ \t]*:?[ \t]*$/gim, '$1')
    .replace(/^(Ideas|Concerns|Expectations):[ \t]*$/gim, '$1')
    .replace(/(\!\[[^\]\n]*\]\([^\n)]+\))[ \t]*(?=!\[)/g, '$1\n');
  // Preserve the original patient information block verbatim. Add a role
  // boundary only when there is exactly one opening and no role summary.
  if (
    /^### Patient Information\s*$/m.test(parsed.actor) &&
    !/^### Role Summary/m.test(parsed.actor) &&
    (parsed.actor.match(/^### Opening Sentence/gm) || []).length === 1
  ) {
    proposal = proposal.replace(
      /(^## 2\. [^\n]+\n\s*)(### Patient Information)/m,
      '$1### Role Summary\n\n$2',
    );
  }
  if (
    !declared &&
    parsed.playable &&
    !/consultation:/i.test(header) &&
    /\b(telephone|video) (consultation|appointment|call)\b/i.test(parsed.actor) &&
    !issues.includes('modality conflict')
  ) {
    const modes = new Set(
      [...parsed.actor.matchAll(/\b(telephone|video) (consultation|appointment|call)\b/gi)].map(
        (m) => m[1].toLowerCase(),
      ),
    );
    if (modes.size === 1 && modes.has(parsed.modality))
      proposal = '> **Consultation:** ' + (parsed.video ? 'Video' : 'Telephone') + '\n' + proposal;
  }
  const reviewedLayout = row.rank === 85 && dir === '/custom' && row.sha === custom85;
  if (reviewedLayout) proposal = organise85(proposal);
  if (!protectedCase && !row.mock && proposal !== raw) {
    const after = validateCaseMd(file, proposal, parsed, raw);
    const words = reviewedLayout
      ? prose
      : (s) => s.replace(/^### Role Summary\s*$/gm, '').replace(/[\s#:]/g, '');
    if (
      after.parsed &&
      ['brief', 'actor', 'rubric', 'references'].every(
        (k) => words(parsed[k]) === words(after.parsed[k]),
      ) &&
      after.errors.length < checked.errors.length &&
      after.errors.every((e) => checked.errors.includes(e))
    ) {
      fs.writeFileSync(path.join(output, id + '.md'), proposal, { flag: 'wx' });
      row.proposal = {
        sha: hash(proposal),
        remaining: after.errors.map(classify),
        requiresReview: true,
      };
    }
  }
  row.issues = [...new Set(issues)];
  record(row);
}
for (const dir of ['/cases', '/custom', '/shared']) {
  for (const file of files(dir)) {
    if (dir === '/cases' && !matchStudyPlan(file)) continue;
    try {
      inspect(dir, file);
    } catch {
      record({
        id: hash(dir + '/' + file).slice(0, 16),
        rank: matchStudyPlan(file)?.rank,
        issues: ['inspection failed'],
      });
    }
  }
}
const report = {
  output,
  checked: records.length,
  planRanks: ranks.size,
  missing: STUDY_PLAN_ENTRIES.filter((e) => !ranks.has(e.rank)).map((e) => e.rank),
  proposals: records.filter((r) => r.proposal).length,
  flagged: records.filter((r) => r.issues.length).length,
  previousReview: records.filter((r) => r.previousReview).length,
  quarantined: records.filter((r) => r.quarantine).length,
  historyProblem: historyProblem || null,
  summary,
};
fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ ...report, records }, null, 2));
console.log(JSON.stringify(report));
if (
  report.missing.length ||
  report.historyProblem ||
  summary['inspection failed'] ||
  summary['clinical patch blocked']
)
  process.exitCode = 1;
