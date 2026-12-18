/** Pure queue, resume and report logic for the active-case audit worker.
 * Nothing here calls a provider. The worker owns file reads and writes; tests
 * exercise these decisions with synthetic states and fixtures. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { STUDY_PLAN_ENTRIES } from '../studio/study-plan.mjs';

export const sha256 = (value) =>
  createHash('sha256')
    .update(String(value ?? ''), 'utf8')
    .digest('hex');

/** Deterministic JSON used to bind a tested overlay to its exact content. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key]))
      .join(',') +
    '}'
  );
}

export function normName(value) {
  return String(value || '')
    .replace(/\.(?:md|json)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function assetKey(file) {
  return (
    String(file || '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/\.md$/i, '') + '.json'
  );
}

/** Resolve a persona overlay the same way the server does: canonical asset
 * name first, then a normalized name match. The caller only reads the result. */
export function findOverlayFile(dir, file) {
  if (!dir || !fs.existsSync(dir)) return null;
  const canonical = path.join(dir, assetKey(file));
  if (fs.existsSync(canonical)) return canonical;
  const want = normName(path.basename(file));
  if (!want) return null;
  const hit = fs.readdirSync(dir).find((name) => name.endsWith('.json') && normName(name) === want);
  return hit ? path.join(dir, hit) : null;
}

function listCaseFiles(dir, isCustom, warnings) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.md')) continue;
    const full = path.join(dir, file);
    try {
      if (!fs.lstatSync(full).isFile()) continue;
    } catch {
      warnings.push({ code: 'unreadable_case', file, mock: false, isCustom });
      continue;
    }
    out.push({ file, full, dir, isCustom });
  }
  return out;
}

/** Build the audit queue with the server's case-bank precedence: curated files
 * win exact-name collisions, custom files fill gaps and unranked extras. */
export function buildJobQueue({
  casesDir,
  customDir,
  studyPlan = STUDY_PLAN_ENTRIES,
  only = '',
  limit = 0,
} = {}) {
  const warnings = [];
  const curatedFiles = listCaseFiles(casesDir, false, warnings);
  const customFiles = listCaseFiles(customDir, true, warnings);
  const curatedExact = new Map();
  const curatedNorm = new Map();
  const customExact = new Map();
  const customNorm = new Map();
  for (const rec of curatedFiles) {
    curatedExact.set(rec.file.toLowerCase(), rec);
    if (!curatedNorm.has(normName(rec.file))) curatedNorm.set(normName(rec.file), rec);
  }
  for (const rec of customFiles) {
    customExact.set(rec.file.toLowerCase(), rec);
    if (!customNorm.has(normName(rec.file))) customNorm.set(normName(rec.file), rec);
  }
  const find = (matchFile) => {
    const exact = String(matchFile || '').toLowerCase();
    return (
      curatedExact.get(exact) ||
      customExact.get(exact) ||
      curatedNorm.get(normName(matchFile)) ||
      customNorm.get(normName(matchFile)) ||
      null
    );
  };
  const jobs = [];
  const seen = new Set();
  for (const entry of studyPlan) {
    const hit = find(entry.matchFile);
    if (!hit) {
      warnings.push({
        code: 'missing_case',
        rank: entry.rank,
        file: entry.matchFile,
        mock: Boolean(entry.mock),
      });
      continue;
    }
    if (seen.has(hit.file.toLowerCase())) {
      warnings.push({
        code: 'duplicate_case',
        rank: entry.rank,
        file: hit.file,
        mock: Boolean(entry.mock),
      });
      continue;
    }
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
  // A same-named custom file is ignored by the live bank when a curated file
  // exists, so it must not appear as a second rank-999 job either.
  for (const rec of customFiles) {
    if (seen.has(rec.file.toLowerCase())) continue;
    if (curatedExact.has(rec.file.toLowerCase())) continue;
    seen.add(rec.file.toLowerCase());
    jobs.push({
      rank: 999,
      week: 'custom',
      isMock: false,
      file: rec.file,
      full: rec.full,
      dir: rec.dir,
      isCustom: true,
    });
  }
  jobs.sort((a, b) => a.rank - b.rank || a.file.localeCompare(b.file));
  let filtered = jobs;
  if (only) {
    const pattern = String(only).trim().toLowerCase();
    // A numeric filter is an exact rank. Treating it as a filename substring
    // would silently spend on unrelated cases (for example ranks containing 4).
    if (/^\d+$/.test(pattern)) {
      filtered = jobs.filter((job) => String(job.rank) === pattern);
    } else {
      filtered = jobs.filter(
        (job) => job.file.toLowerCase().includes(pattern) || String(job.rank) === pattern,
      );
    }
  }
  if (limit > 0) filtered = filtered.slice(0, limit);
  return { jobs, filteredJobs: filtered, warnings };
}

/** New mock entries are stored without the mock filename. A rank-only key
 * lets a later run find them while keeping mock titles out of new checkpoints. */
export function entryKey(job) {
  return job.isMock ? `mock:${job.rank}` : job.file;
}

export function getEntry(state, job) {
  const items = state?.items || {};
  return items[entryKey(job)] || (job.isMock ? items[job.file] : undefined);
}

const LEGACY_MOCK_NOTES = new Set([
  'error_redacted',
  'Mock reserved for offline checks',
  'reserved_mock',
]);

/** Recover a skip outcome only when the stored entry carries positive
 * evidence. A redacted or unknown historical error stays a failure. */
export function legacySkipEvidence(entry, job) {
  if (!entry || entry.status !== 'failed') return null;
  if (Number(entry.usd || 0) !== 0 || entry.repairedMd) return null;
  const notes = Array.isArray(entry.notes) ? entry.notes.map(String) : [];
  if (job.isMock && entry.mock === true && notes.every((note) => LEGACY_MOCK_NOTES.has(note))) {
    return {
      status: 'skipped',
      skipReason: 'reserved_mock',
      derived: true,
      legacyStatus: 'failed',
      legacyNotes: notes,
    };
  }
  const protection = job.protection || { protected: false, hashMatches: false };
  if (
    protection.protected &&
    notes.length > 0 &&
    notes.every((note) => /^Clinically protected source(?:\. Review manually\.)?$/.test(note))
  ) {
    return {
      status: 'skipped',
      skipReason: protection.hashMatches ? 'clinically_protected' : 'protected_source_changed',
      derived: true,
      legacyStatus: 'failed',
      legacyNotes: notes,
    };
  }
  return null;
}

const LEGACY_FAILURE_PATTERNS = [
  [/Conflicting audit findings|internally inconsistent/i, 'audit_inconsistent'],
  [/Incomplete provider result/i, 'provider_incomplete'],
  [/Insufficient audit budget/i, 'budget_exhausted'],
  [/^Paused$|Paused/i, 'paused'],
  [/Second (?:review|audit pass) still flagged/i, 'repair_review_rejected'],
  [/md_repair_failed|Repair returned/i, 'repair_failed'],
  [/Missing provider usage/i, 'provider_usage_missing'],
  [/Empty Vertex response/i, 'provider_empty'],
  [/Vertex .*HTTP \d+/i, 'provider_http'],
  [/^Vertex call failed/i, 'provider_error'],
];

export function legacyFailure(notes) {
  const text = (Array.isArray(notes) ? notes : []).map(String).join('; ');
  for (const [pattern, code] of LEGACY_FAILURE_PATTERNS) {
    if (pattern.test(text)) return { stage: 'unknown', code, derived: true };
  }
  return { stage: 'unknown', code: 'unclassified', derived: true };
}

/** New results bind the tested overlay, smoke metadata and Markdown hash in
 * state. Rows from the earlier worker lack this evidence and are not counted
 * as verified passes on resume or in the report. */
export function hasBindingEvidence(entry) {
  return Boolean(
    entry &&
      typeof entry.overlayGenerated === 'boolean' &&
      entry.overlayTested &&
      typeof entry.overlayTested === 'object' &&
      typeof entry.overlayTested.source === 'string' &&
      'sha256' in entry.overlayTested &&
      entry.smoke &&
      typeof entry.smoke === 'object' &&
      typeof entry.smoke.pass === 'boolean' &&
      'testedOverlaySha' in entry.smoke &&
      typeof entry.smoke.testedMarkdownSha === 'string',
  );
}

/** Effective outcome for report/plan/view purposes. This never mutates state:
 * historical failed rows are only shown as exclusions when evidence matches. */
export function deriveOutcome(entry, job) {
  const mock = Boolean(job?.isMock || entry?.mock);
  const base = { rank: entry?.rank ?? job?.rank ?? null, mock };
  if (!entry) return { ...base, status: 'pending' };
  const legacySkip = legacySkipEvidence(entry, job);
  if (legacySkip) return { ...base, ...legacySkip, sha: entry.sha, updatedAt: entry.updatedAt };
  if (entry.status === 'skipped') {
    return {
      ...base,
      status: 'skipped',
      skipReason: entry.skipReason || 'unspecified',
      sha: entry.sha,
      updatedAt: entry.updatedAt,
    };
  }
  if (entry.status === 'failed') {
    return {
      ...base,
      status: 'failed',
      failure: entry.failure || legacyFailure(entry.notes),
      sha: entry.sha,
      updatedAt: entry.updatedAt,
    };
  }
  if (
    (entry.status === 'passed' || entry.status === 'needs_review') &&
    !hasBindingEvidence(entry)
  ) {
    return {
      ...base,
      status: 'legacy_unverified',
      underlyingStatus: entry.status,
      sha: entry.sha,
      updatedAt: entry.updatedAt,
    };
  }
  if (['passed', 'needs_review', 'pending'].includes(entry.status)) {
    return {
      ...base,
      status: entry.status,
      sha: entry.sha,
      updatedAt: entry.updatedAt,
      failure: entry.failure,
    };
  }
  return {
    ...base,
    status: 'failed',
    failure: { stage: 'state', code: 'unknown_status', derived: true },
    sha: entry.sha,
    updatedAt: entry.updatedAt,
  };
}

export const PROPOSAL_BINDING_VERSION = 2;
const OVERLAY_SOURCES = new Set(['generated', 'existing', 'none']);

function proposalHasBinding(proposal) {
  return Boolean(
    proposal &&
      proposal.bindingVersion === PROPOSAL_BINDING_VERSION &&
      typeof proposal.file === 'string' &&
      typeof proposal.rank === 'number' &&
      proposal.overlayTested &&
      typeof proposal.overlayTested === 'object' &&
      proposal.smoke &&
      typeof proposal.smoke === 'object',
  );
}

/** Validate a stored proposal bundle against its source, case identity and
 * checkpoint. A new pass must bind a generated overlay and a clean two-turn
 * smoke result. Review candidates may legitimately use a fallback or no
 * overlay. Legacy bundles are returned as legacy, never as verified or as a
 * reason to silently regenerate. */
export function checkProposal(
  proposal,
  { sourceSha = null, status = null, file = null, rank = null, entry = null } = {},
) {
  const problems = [];
  const fail = (legacy = false) => ({
    ok: false,
    problems,
    legacy,
    verified: false,
  });
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    problems.push('not_object');
    return fail();
  }
  const entryBound = hasBindingEvidence(entry);
  const bound = proposalHasBinding(proposal);
  if (!bound && !entryBound) {
    problems.push('legacy_unbound');
    return fail(true);
  }
  if (!bound) problems.push('missing_proposal_binding');

  if (proposal.requiresHumanReview !== true) problems.push('missing_requires_human_review');
  const hex = /^[a-f0-9]{64}$/i;
  if (!hex.test(String(proposal.sourceSha || ''))) problems.push('invalid_source_sha');
  else if (sourceSha && proposal.sourceSha !== sourceSha) problems.push('source_sha_mismatch');
  else if (entry?.sha && proposal.sourceSha !== entry.sha) {
    problems.push('checkpoint_source_sha_mismatch');
  }
  if (!hex.test(String(proposal.proposedSha || ''))) problems.push('invalid_proposed_sha');
  if (!['passed', 'needs_review'].includes(proposal.status)) problems.push('invalid_status');
  if (status && proposal.status !== status) problems.push('status_mismatch');
  if (entry?.status && proposal.status !== entry.status) problems.push('status_mismatch');
  if (file && proposal.file !== undefined && proposal.file !== file)
    problems.push('case_file_mismatch');
  if (rank !== null && proposal.rank !== undefined && proposal.rank !== rank) {
    problems.push('case_rank_mismatch');
  }
  if (entry?.file !== undefined && proposal.file !== undefined && entry.file !== proposal.file) {
    problems.push('checkpoint_case_file_mismatch');
  }
  if (entry?.rank !== undefined && proposal.rank !== undefined && entry.rank !== proposal.rank) {
    problems.push('checkpoint_case_rank_mismatch');
  }
  const hasMarkdown = typeof proposal.markdown === 'string';
  if (proposal.markdown !== null && proposal.markdown !== undefined && !hasMarkdown) {
    problems.push('invalid_markdown');
  }
  if (hasMarkdown) {
    if (proposal.proposedSha !== sha256(proposal.markdown)) problems.push('proposed_sha_mismatch');
  } else if (
    !problems.includes('invalid_proposed_sha') &&
    proposal.proposedSha !== proposal.sourceSha
  ) {
    problems.push('unexpected_markdown_absent');
  }
  const expectedMarkdownSha = hasMarkdown ? sha256(proposal.markdown) : proposal.sourceSha;
  if (bound) {
    if (typeof proposal.testedMarkdownSha !== 'string') {
      problems.push('missing_tested_markdown_sha');
    } else if (proposal.testedMarkdownSha !== expectedMarkdownSha) {
      problems.push('tested_markdown_sha_mismatch');
    }
    if (typeof proposal.smokePass !== 'boolean') problems.push('invalid_smoke_pass');
    if (!Array.isArray(proposal.reviewFlags)) problems.push('invalid_review_flags');
    if (typeof proposal.manualReview !== 'boolean') problems.push('invalid_manual_review');

    const smoke = proposal.smoke;
    const tested = proposal.overlayTested;
    if (entry && entry.auditAction !== proposal.auditAction) {
      problems.push('checkpoint_audit_action_mismatch');
    }
    if (proposal.audit && proposal.audit.action !== proposal.auditAction) {
      problems.push('audit_action_mismatch');
    }
    if (smoke.skipped && (smoke.pass || smoke.turns !== 0)) {
      problems.push('skipped_smoke_inconsistent');
    }
    if (typeof smoke.pass !== 'boolean' || smoke.pass !== proposal.smokePass) {
      problems.push('smoke_pass_mismatch');
    }
    const auditOnlyManual =
      proposal.status === 'needs_review' &&
      proposal.manualReview === true &&
      smoke.skipped === true &&
      smoke.turns === 0;
    if (smoke.turns !== 2 && !auditOnlyManual) problems.push('smoke_turns_mismatch');
    if (!Array.isArray(smoke.issues)) problems.push('invalid_smoke_issues');
    if (smoke.testedMarkdownSha !== expectedMarkdownSha) {
      problems.push('smoke_markdown_sha_mismatch');
    }
    if (typeof proposal.overlayGenerated !== 'boolean') {
      problems.push('invalid_overlay_generated');
    }
    if (!OVERLAY_SOURCES.has(tested.source)) problems.push('invalid_overlay_source');
    if (!['v3', 'unversioned-v3', 'legacy', 'none'].includes(tested.kind)) {
      problems.push('invalid_overlay_kind');
    }
    if (typeof tested.includedInPrompt !== 'boolean') {
      problems.push('invalid_overlay_prompt_flag');
    }

    let content = null;
    if (tested.source === 'generated') {
      if (proposal.overlayGenerated !== true) problems.push('overlay_generated_flag_mismatch');
      if (
        !proposal.overlay ||
        typeof proposal.overlay !== 'object' ||
        Array.isArray(proposal.overlay)
      ) {
        problems.push('missing_generated_overlay');
      } else {
        content = proposal.overlay;
      }
      if (tested.kind !== 'v3' || tested.version !== 3) {
        problems.push('generated_overlay_version_mismatch');
      }
      if (tested.includedInPrompt !== true) problems.push('generated_overlay_not_in_prompt');
    } else {
      if (proposal.overlayGenerated !== false) problems.push('overlay_generated_flag_mismatch');
      if (proposal.overlay !== null && proposal.overlay !== undefined) {
        problems.push('unexpected_generated_overlay');
      }
      if (tested.source === 'existing') {
        if (
          !tested.content ||
          typeof tested.content !== 'object' ||
          Array.isArray(tested.content)
        ) {
          problems.push('missing_existing_overlay_content');
        } else {
          content = tested.content;
        }
        if (!['v3', 'unversioned-v3', 'legacy'].includes(tested.kind)) {
          problems.push('invalid_existing_overlay_kind');
        }
        if (tested.includedInPrompt !== true) problems.push('existing_overlay_not_in_prompt');
      } else {
        if (tested.content !== null && tested.content !== undefined) {
          problems.push('unexpected_overlay_content');
        }
        if (tested.kind !== 'none' || tested.version !== null) {
          problems.push('overlay_none_mismatch');
        }
        if (tested.includedInPrompt !== false) problems.push('overlay_none_prompt_flag');
      }
    }
    const computedOverlaySha = content ? sha256(stableStringify(content)) : null;
    if (content?.file !== undefined && content.file !== proposal.file) {
      problems.push('overlay_case_mismatch');
    }
    if (tested.source === 'generated' && content?.version !== 3) {
      problems.push('generated_overlay_content_version');
    }
    if (tested.sha256 !== computedOverlaySha) problems.push('overlay_sha_mismatch');
    if (smoke.testedOverlaySha !== computedOverlaySha) {
      problems.push('smoke_overlay_sha_mismatch');
    }

    if (entry) {
      if (entry.repairedMd !== undefined && Boolean(entry.repairedMd) !== hasMarkdown) {
        problems.push('checkpoint_markdown_mismatch');
      }
      if (entry.sha !== undefined && entry.sha !== proposal.sourceSha) {
        problems.push('checkpoint_source_sha_mismatch');
      }
      if (entryBound) {
        if (entry.overlayGenerated !== proposal.overlayGenerated) {
          problems.push('checkpoint_overlay_generated_mismatch');
        }
        if (entry.overlayVersion !== (tested.version ?? 1)) {
          problems.push('checkpoint_overlay_version_mismatch');
        }
        const et = entry.overlayTested;
        if (
          et.source !== tested.source ||
          et.kind !== tested.kind ||
          et.version !== tested.version ||
          et.sha256 !== tested.sha256 ||
          et.includedInPrompt !== tested.includedInPrompt
        ) {
          problems.push('checkpoint_overlay_mismatch');
        }
        if (entry.smokePass !== proposal.smokePass) problems.push('checkpoint_smoke_pass_mismatch');
        if (
          entry.smoke.pass !== smoke.pass ||
          Boolean(entry.smoke.skipped) !== Boolean(smoke.skipped) ||
          entry.smoke.turns !== smoke.turns ||
          entry.smoke.testedOverlaySha !== smoke.testedOverlaySha ||
          entry.smoke.testedMarkdownSha !== smoke.testedMarkdownSha
        ) {
          problems.push('checkpoint_smoke_mismatch');
        }
        if (JSON.stringify(entry.smoke.issues || []) !== JSON.stringify(smoke.issues || [])) {
          problems.push('checkpoint_smoke_issues_mismatch');
        }
        if (
          JSON.stringify(entry.reviewFlags || []) !== JSON.stringify(proposal.reviewFlags || [])
        ) {
          problems.push('checkpoint_flags_mismatch');
        }
        if (Boolean(entry.manualReview) !== Boolean(proposal.manualReview)) {
          problems.push('checkpoint_manual_review_mismatch');
        }
      }
    }

    if (proposal.status === 'passed') {
      if (hasMarkdown || proposal.auditAction !== 'none' || proposal.failure) {
        problems.push('passed_with_unresolved_action');
      }
      if (proposal.smokePass !== true || smoke.pass !== true || (smoke.issues || []).length) {
        problems.push('passed_with_smoke_warning');
      }
      if (proposal.overlayGenerated !== true || tested.source !== 'generated') {
        problems.push('passed_without_generated_overlay');
      }
      if (proposal.manualReview !== false) problems.push('passed_manual_review');
      if ((proposal.reviewFlags || []).length) problems.push('passed_with_review_flags');
      if (entry) {
        if (entry.auditAction !== 'none') problems.push('passed_with_audit_action');
        if ((entry.notes || []).length) problems.push('passed_with_notes');
        if (entry.overlayVersion !== 3) problems.push('passed_overlay_version');
        if (entry.manualReview) problems.push('passed_manual_review');
        if ((entry.reviewFlags || []).length) problems.push('passed_with_review_flags');
        if (entry.failure) problems.push('passed_with_failure');
      }
    } else if (
      proposal.smokePass === true &&
      (smoke.pass !== true || (smoke.issues || []).length)
    ) {
      problems.push('smoke_pass_inconsistent');
    }
    if (proposal.manualReview === true) {
      const action = proposal.auditAction ?? entry?.auditAction;
      if (action !== 'manual_review') problems.push('manual_review_action_mismatch');
    }
  }
  return { ok: problems.length === 0, problems, legacy: false, verified: problems.length === 0 };
}

function readProposalSafe(entry, readProposal) {
  if (!entry?.proposalFile) return { ok: false, problem: 'proposal_missing' };
  try {
    const result = readProposal(entry.proposalFile);
    if (!result?.ok) return { ok: false, problem: result?.problem || 'proposal_unreadable' };
    return result;
  } catch {
    return { ok: false, problem: 'proposal_unreadable' };
  }
}

/** Decide one job's action without touching state. Excluded jobs are checked
 * before --force, so no flag can cause a mock or protected source to be sent. */
export function planJob({ job, entry, force = false, retryFailed = false, readProposal = null }) {
  const outcome = deriveOutcome(entry, job);
  const protection = job.protection || { protected: false, hashMatches: false };
  const sourceSha = job.currentSha;
  const base = {
    key: entryKey(job),
    rank: job.rank,
    file: job.isMock ? undefined : job.file,
    mock: Boolean(job.isMock),
    priorStatus: outcome.status,
    priorReportedStatus: outcome.underlyingStatus || null,
    priorSkipReason: outcome.skipReason || null,
    priorFailure: outcome.failure || null,
    sourceSha,
    outcome,
  };
  if (job.isMock) {
    const already =
      (entry?.status === 'skipped' && entry.skipReason === 'reserved_mock') ||
      (outcome.derived && outcome.status === 'skipped' && outcome.skipReason === 'reserved_mock');
    return {
      ...base,
      action: 'skip',
      reason: 'reserved_mock',
      skipReason: 'reserved_mock',
      recordSkip: !already,
      providerCalls: 0,
    };
  }
  if (protection.protected) {
    const skipReason = protection.hashMatches ? 'clinically_protected' : 'protected_source_changed';
    const already =
      (entry?.status === 'skipped' && entry.skipReason === skipReason && entry.sha === sourceSha) ||
      (outcome.derived && outcome.status === 'skipped' && outcome.skipReason === skipReason);
    return {
      ...base,
      action: 'skip',
      reason: skipReason,
      skipReason,
      recordSkip: !already,
      providerCalls: 0,
    };
  }
  if (force) return { ...base, action: 'run', reason: 'forced', providerCalls: 'eligible' };
  if (outcome.status === 'legacy_unverified') {
    return {
      ...base,
      action: 'skip',
      reason: 'legacy_unverified',
      legacyUnverified: true,
      providerCalls: 0,
    };
  }
  if (outcome.status === 'pending') {
    return { ...base, action: 'run', reason: 'new_or_pending', providerCalls: 'eligible' };
  }
  if (outcome.status === 'failed') {
    if (retryFailed) {
      return { ...base, action: 'run', reason: 'retry_failed', providerCalls: 'eligible' };
    }
    return {
      ...base,
      action: 'skip',
      reason: `failed_${outcome.failure?.code || 'unclassified'}`,
      providerCalls: 0,
    };
  }
  if (outcome.status === 'skipped') {
    if (entry?.sha === sourceSha) {
      return { ...base, action: 'skip', reason: 'already_skipped', providerCalls: 0 };
    }
    return {
      ...base,
      action: 'run',
      reason: 'source_changed_after_skip',
      providerCalls: 'eligible',
    };
  }
  if (entry?.sha !== sourceSha) {
    return { ...base, action: 'run', reason: 'source_changed', providerCalls: 'eligible' };
  }
  const proposal = readProposalSafe(entry, readProposal);
  if (!proposal.ok) {
    return {
      ...base,
      action: 'run',
      reason: proposal.problem,
      providerCalls: 'eligible',
      proposalProblem: proposal.problem,
    };
  }
  const checked = checkProposal(proposal.value, {
    sourceSha,
    status: entry.status,
    file: job.file,
    rank: job.rank,
    entry,
  });
  if (!checked.ok) {
    return {
      ...base,
      action: 'run',
      reason: 'proposal_' + checked.problems[0],
      providerCalls: 'eligible',
      proposalProblem: checked.problems[0],
    };
  }
  return {
    ...base,
    action: 'skip',
    reason: 'already_complete',
    providerCalls: 0,
    proposalChecked: true,
  };
}

export function planJobs({ jobs, state, force = false, retryFailed = false, readProposal = null }) {
  const plan = jobs.map((job) =>
    planJob({ job, entry: getEntry(state, job), force, retryFailed, readProposal }),
  );
  const counts = {
    total: plan.length,
    run: plan.filter((item) => item.action === 'run').length,
    skip: plan.filter((item) => item.action === 'skip').length,
    excluded: plan.filter(
      (item) =>
        item.mock ||
        ['reserved_mock', 'clinically_protected', 'protected_source_changed'].includes(item.reason),
    ).length,
    recordSkip: plan.filter((item) => item.recordSkip).length,
    alreadyComplete: plan.filter((item) => item.reason === 'already_complete').length,
    failedSkipped: plan.filter((item) => item.reason.startsWith('failed_')).length,
    proposalRetry: plan.filter((item) => item.proposalProblem).length,
    stale: plan.filter((item) => item.reason === 'source_changed').length,
    legacyUnverified: plan.filter((item) => item.reason === 'legacy_unverified').length,
  };
  return { plan, counts };
}

export function statusFor({
  notes = [],
  reviewFlags = [],
  overlayGenerated = false,
  smokePass = false,
  manualReview = false,
}) {
  if (manualReview || reviewFlags.length || !overlayGenerated || !smokePass) return 'needs_review';
  if (notes.some(Boolean)) return 'needs_review';
  return 'passed';
}

function publicEntry(entry, outcome) {
  if (entry.mock || outcome.mock) {
    const out = {
      rank: entry.rank ?? outcome.rank,
      mock: true,
      ref: `reserved-mock-${entry.rank ?? outcome.rank}`,
      status: outcome.status,
    };
    if (outcome.underlyingStatus) out.underlyingStatus = outcome.underlyingStatus;
    if (entry.skipReason) out.skipReason = entry.skipReason;
    if (outcome.skipReason) out.skipReason = outcome.skipReason;
    if (outcome.status === 'failed') {
      out.failure = { stage: 'unknown', code: 'redacted' };
      out.notes = ['historical failure details redacted'];
    }
    return out;
  }
  const out = {
    rank: entry.rank,
    file: entry.file,
    mock: false,
    status: outcome.status,
  };
  for (const key of [
    'sha',
    'skipReason',
    'failure',
    'notes',
    'reviewFlags',
    'manualReview',
    'auditAction',
    'repairedMd',
    'overlayVersion',
    'overlayGenerated',
    'overlayTested',
    'smokePass',
    'smoke',
    'models',
    'proposalFile',
    'stopReason',
    'stale',
    'previousStatus',
    'previousSha',
    'usd',
    'updatedAt',
  ]) {
    if (entry[key] !== undefined) out[key] = entry[key];
  }
  if (outcome.failure && !out.failure) out.failure = outcome.failure;
  if (outcome.skipReason) out.skipReason = outcome.skipReason;
  if (outcome.underlyingStatus) out.underlyingStatus = outcome.underlyingStatus;
  return out;
}

function listLines(entries, describe) {
  if (!entries.length) return ['- None'];
  return entries.map((entry) => '- ' + describe(entry));
}

/** Build both report formats. Every job appears exactly once in the counts so
 * total = passed + needsReview + failed + skipped + pending. */
export function buildReport({
  jobs,
  state,
  now = new Date().toISOString(),
  scope = null,
  readProposal = null,
}) {
  const rows = jobs.map((job) => {
    const persisted = getEntry(state, job);
    const entry = persisted || {
      rank: job.rank,
      file: job.file,
      mock: Boolean(job.isMock),
    };
    const outcome = deriveOutcome(persisted || null, job);
    // A paused run can stop before a corrupt or stale bundle is revisited.
    // Preserve the checkpoint, but never count that historical result as current.
    if (readProposal && ['passed', 'needs_review'].includes(outcome.status)) {
      const decision = planJob({ job, entry, readProposal });
      if (decision.reason !== 'already_complete') {
        const pending = { status: 'pending', rank: job.rank, mock: Boolean(job.isMock) };
        const row = { ...pending, file: job.file, stopReason: decision.reason };
        return { job, entry: row, outcome: pending, public: publicEntry(row, pending) };
      }
    }
    return { job, entry, outcome, public: publicEntry(entry, outcome) };
  });
  const entries = rows.map((row) => row.public);
  const verifiedEntries = entries.filter((entry) => entry.status !== 'legacy_unverified');
  const count = (status) => entries.filter((entry) => entry.status === status).length;
  const skipReasons = {};
  const failureReasons = {};
  for (const entry of entries) {
    if (entry.status === 'skipped') {
      const reason = entry.skipReason || 'unspecified';
      skipReasons[reason] = (skipReasons[reason] || 0) + 1;
    }
    if (entry.status === 'failed') {
      const reason = entry.failure?.code || 'unclassified';
      failureReasons[reason] = (failureReasons[reason] || 0) + 1;
    }
  }
  const counts = {
    total: entries.length,
    passed: count('passed'),
    needsReview: count('needs_review'),
    failed: count('failed'),
    skipped: count('skipped'),
    pending: count('pending'),
    legacyUnverified: count('legacy_unverified'),
    legacyUnderlying: {
      passed: entries.filter(
        (entry) => entry.status === 'legacy_unverified' && entry.underlyingStatus === 'passed',
      ).length,
      needsReview: entries.filter(
        (entry) =>
          entry.status === 'legacy_unverified' && entry.underlyingStatus === 'needs_review',
      ).length,
    },
    mdRepaired: verifiedEntries.filter(
      (entry) =>
        entry.repairedMd === true && Boolean(entry.proposalFile) && entry.status !== 'failed',
    ).length,
    repairDraftsWithoutProposal: verifiedEntries.filter(
      (entry) => entry.repairedMd === true && (!entry.proposalFile || entry.status === 'failed'),
    ).length,
    legacyEdited: entries.filter(
      (entry) =>
        entry.status === 'legacy_unverified' &&
        entry.repairedMd === true &&
        Boolean(entry.proposalFile),
    ).length,
    overlayGenerated: verifiedEntries.filter((entry) => entry.overlayGenerated === true).length,
    overlayVersion3: verifiedEntries.filter((entry) => entry.overlayVersion === 3).length,
    smokePassed: verifiedEntries.filter((entry) => entry.smokePass === true).length,
    smokeWithGeneratedOverlay: verifiedEntries.filter(
      (entry) => entry.smokePass === true && entry.overlayTested?.source === 'generated',
    ).length,
    smokeWithExistingOverlay: verifiedEntries.filter(
      (entry) => entry.smokePass === true && entry.overlayTested?.source === 'existing',
    ).length,
    smokeWithoutOverlay: verifiedEntries.filter(
      (entry) => entry.smokePass === true && entry.overlayTested?.source === 'none',
    ).length,
    smokeUnbound: verifiedEntries.filter(
      (entry) => entry.smokePass === true && !entry.overlayTested,
    ).length,
    legacyDerivedSkips: rows.filter(
      (row) => row.outcome.derived && row.outcome.status === 'skipped',
    ).length,
  };
  const itemUsd = [
    ...Object.values(state.items || {}),
    ...Object.values(state.history || {}),
  ].reduce((sum, item) => sum + (Number(item?.usd) || 0), 0);
  const totalUsd = Number((state.totalUsd || 0).toFixed(4));
  const settledItemUsd = Number(itemUsd.toFixed(4));
  const completion = {
    status:
      counts.pending > 0
        ? 'incomplete'
        : counts.failed > 0
          ? 'failed'
          : counts.legacyUnverified > 0
            ? 'legacy_unverified'
            : 'complete',
    complete: counts.pending === 0 && counts.failed === 0 && counts.legacyUnverified === 0,
    pending: counts.pending,
    failed: counts.failed,
    legacyUnverified: counts.legacyUnverified,
  };
  const report = {
    schemaVersion: 2,
    updatedAt: now,
    project: state.project || null,
    auditModel: state.auditModel || null,
    smokeModel: state.smokeModel || null,
    scope,
    totalUsd,
    settledItemUsd,
    retainedReservationUsd: Number(Math.max(0, totalUsd - settledItemUsd).toFixed(4)),
    totalGbpEst: Number((totalUsd * 0.79).toFixed(4)),
    counts,
    completion,
    skipReasons,
    failureReasons,
    needsReview: entries.filter(
      (entry) => entry.status === 'needs_review' || entry.status === 'failed',
    ),
    failed: entries.filter((entry) => entry.status === 'failed'),
    skipped: entries.filter((entry) => entry.status === 'skipped'),
    pending: entries.filter((entry) => entry.status === 'pending'),
    legacyUnverified: entries.filter((entry) => entry.status === 'legacy_unverified'),
    repairedCases: verifiedEntries.filter(
      (entry) =>
        entry.repairedMd === true && Boolean(entry.proposalFile) && entry.status !== 'failed',
    ),
  };
  const label = (entry) => {
    const name = entry.mock ? '[reserved mock]' : `\`${entry.file}\``;
    const status =
      entry.status === 'legacy_unverified' && entry.underlyingStatus
        ? `legacy_unverified (old ${entry.underlyingStatus})`
        : entry.status;
    const reason = entry.skipReason
      ? `: ${entry.skipReason}`
      : entry.failure?.code
        ? `: ${entry.failure.stage}/${entry.failure.code}`
        : entry.stopReason
          ? `: ${entry.stopReason}`
          : '';
    const flags = entry.reviewFlags?.length ? ` [${entry.reviewFlags.join(', ')}]` : '';
    const notes =
      !entry.mock && Array.isArray(entry.notes) && entry.notes.length
        ? ` — ${entry.notes.join('; ')}`
        : '';
    return `#${entry.rank} ${name} — ${status}${reason}${flags}${notes}`;
  };
  const md = [
    '# SCA Studio — Active Case Audit Report',
    '',
    `- **Updated:** ${report.updatedAt}`,
    ...(scope
      ? [
          `- **Scope:** ${scope.cases} case(s)${scope.only ? `, --only ${scope.only}` : ''}${scope.limit ? `, --limit ${scope.limit}` : ''}`,
        ]
      : []),
    `- **Models:** audit ${report.auditModel || 'unknown'}; smoke ${report.smokeModel || 'unknown'}`,
    `- **Outcome total:** ${counts.total} (Passed automated checks: ${counts.passed}, Needs review: ${counts.needsReview}, Failed: ${counts.failed}, Skipped: ${counts.skipped}, Pending: ${counts.pending}, Legacy unverified: ${counts.legacyUnverified})`,
    `- **Automated checks passed:** ${counts.passed}/${counts.total} — still requires human review; not a publication decision`,
    `- **Completion:** ${completion.status} (pending: ${completion.pending}, failed: ${completion.failed}; legacy unverified: ${completion.legacyUnverified})`,
    ...(counts.legacyUnverified
      ? [
          `- **Legacy unverified:** ${counts.legacyUnverified} (old passed: ${counts.legacyUnderlying.passed}, old needs-review: ${counts.legacyUnderlying.needsReview}) — not counted as verified; these predate overlay/smoke binding and are not automatically regenerated`,
        ]
      : []),
    `- **Expected exclusions (no paid generation):** ${counts.skipped} (${
      Object.entries(skipReasons)
        .map(([reason, value]) => `${reason}: ${value}`)
        .join(', ') || 'none'
    })`,
    `- **Markdown edits proposed:** ${counts.mdRepaired} (all require independent review)`,
    ...(counts.repairDraftsWithoutProposal
      ? [
          `- **Repair drafts without a saved proposal:** ${counts.repairDraftsWithoutProposal} (not counted as edits)`,
        ]
      : []),
    `- **New v3 candidates generated:** ${counts.overlayGenerated}; effective overlay v3: ${counts.overlayVersion3}`,
    `- **2-turn smoke passed:** ${counts.smokePassed}/${counts.total} (with generated overlay: ${counts.smokeWithGeneratedOverlay}; with existing overlay: ${counts.smokeWithExistingOverlay}; without overlay: ${counts.smokeWithoutOverlay}; unbound legacy rows: ${counts.smokeUnbound})`,
    `- **2-turn smoke is a minimal check, not a full consultation or publication approval**`,
    `- **Estimated spend including reservations:** $${report.totalUsd.toFixed(3)} (settled item costs: $${report.settledItemUsd.toFixed(3)}; retained/unattributed reservations: $${report.retainedReservationUsd.toFixed(3)}) (~£${report.totalGbpEst.toFixed(3)})`,
    ...(counts.legacyDerivedSkips
      ? [
          `- **Legacy state note:** ${counts.legacyDerivedSkips} historical failed row(s) are shown as exclusions from stored evidence; the original state was not rewritten.`,
        ]
      : []),
    '',
    '## Needs Review',
    ...listLines(
      entries.filter((entry) => entry.status === 'needs_review'),
      label,
    ),
    '',
    '## Failed',
    ...listLines(
      entries.filter((entry) => entry.status === 'failed'),
      label,
    ),
    '',
    '## Skipped (Expected Exclusions)',
    ...listLines(
      entries.filter((entry) => entry.status === 'skipped'),
      label,
    ),
    '',
    '## Pending / Interrupted',
    ...listLines(
      entries.filter((entry) => entry.status === 'pending'),
      label,
    ),
    '',
    '## Legacy Unverified (Not Counted as Passed)',
    ...listLines(
      entries.filter((entry) => entry.status === 'legacy_unverified'),
      label,
    ),
    '',
    '## Markdown Edits Proposed',
    ...listLines(
      entries.filter((entry) => entry.repairedMd === true),
      label,
    ),
    '',
  ];
  return { report, markdown: md.join('\n') };
}
