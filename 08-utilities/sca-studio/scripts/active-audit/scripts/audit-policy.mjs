/** Worker policy errors carry a stable code so state and reports can record a
 * safe stage/reason without retaining raw provider text. */
export class AuditPolicyError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'AuditPolicyError';
    this.code = code;
    Object.assign(this, extra);
  }
}

const SEVERITIES = new Set(['critical', 'major', 'minor']);
const ACTIONS = new Set(['repair', 'manual_review', 'none']);
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;

function malformed(detail) {
  throw new AuditPolicyError('audit_malformed', 'Incomplete audit response', { detail });
}

function inconsistent(detail) {
  throw new AuditPolicyError('audit_inconsistent', 'Audit response is internally inconsistent', {
    detail,
  });
}

/** Validate one examiner response. A parse failure is never a pass.
 *
 * `recommendedAction` separates "repair this safely" from "a serious finding
 * needs a human instead of an automated rewrite". The older schema had no way
 * to express the second case, so a serious issue plus needsMdRepair=false was
 * always treated as a contradiction. Legacy responses without an action still
 * fail closed on that combination.
 */
export function parseAudit(text, { deterministicErrors = 0 } = {}) {
  const deterministicCount = Number.isFinite(deterministicErrors)
    ? Math.max(0, Math.floor(deterministicErrors))
    : 0;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    malformed('invalid_json');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) malformed('not_object');
  if (typeof data.needsMdRepair !== 'boolean') malformed('needsMdRepair');
  if (
    !Array.isArray(data.issues) ||
    !data.issues.every(
      (x) =>
        x &&
        typeof x === 'object' &&
        !Array.isArray(x) &&
        SEVERITIES.has(x.severity) &&
        nonEmpty(x.category) &&
        nonEmpty(x.summary),
    )
  ) {
    malformed('issues');
  }
  if ('recommendedAction' in data && !ACTIONS.has(data.recommendedAction)) {
    malformed('recommendedAction');
  }
  if ('repairInstructions' in data && typeof data.repairInstructions !== 'string') {
    malformed('repairInstructions');
  }
  const serious = data.issues.some((x) => x.severity !== 'minor');
  let action = data.recommendedAction;
  if (action) {
    if (data.needsMdRepair !== (action === 'repair')) {
      inconsistent('action_vs_needsMdRepair');
    }
    if (action === 'repair') {
      if (!serious && deterministicCount <= 0) {
        inconsistent('repair_without_serious_or_deterministic_finding');
      }
      if (!nonEmpty(data.repairInstructions || '')) malformed('repairInstructions_missing');
    } else if (action === 'manual_review') {
      if (!serious) inconsistent('manual_review_without_serious_finding');
    } else if (serious) {
      inconsistent('none_with_serious_finding');
    }
  } else {
    // Backward compatibility for responses produced before the action field.
    if (serious && !data.needsMdRepair) inconsistent('severity_vs_needsMdRepair');
    if (!serious && data.needsMdRepair && deterministicCount <= 0) {
      inconsistent('repair_without_serious_or_deterministic_finding');
    }
    action = data.needsMdRepair ? 'repair' : 'none';
  }
  return { ...data, recommendedAction: action };
}

/** Persist the estimate before sending. Keep the reservation on ambiguous failure
 * or restart. This bounds local estimates, not the provider invoice. */
export function reserve(state, maximum, estimate, persist) {
  if (![state.totalUsd, maximum, estimate].every((x) => Number.isFinite(x) && x >= 0)) {
    throw new AuditPolicyError('invalid_reservation', 'Invalid reservation inputs');
  }
  if (estimate <= 0)
    throw new AuditPolicyError('invalid_reservation', 'Invalid reservation estimate');
  if (state.totalUsd + estimate > maximum) {
    throw new AuditPolicyError('budget_exhausted', 'Insufficient audit budget');
  }
  state.totalUsd += estimate;
  persist();
  return (actual) => {
    if (!Number.isFinite(actual) || actual < 0) {
      throw new AuditPolicyError('invalid_usage', 'Invalid usage');
    }
    state.totalUsd = Math.max(0, state.totalUsd - estimate) + actual;
    persist();
  };
}
