/** Refuse incomplete examiner responses. A parse failure is never a pass. */
export function parseAudit(text) {
  const data = JSON.parse(text);
  if (
    typeof data?.needsMdRepair !== 'boolean' ||
    !Array.isArray(data.issues) ||
    !data.issues.every(
      (x) =>
        ['critical', 'major', 'minor'].includes(x?.severity) &&
        typeof x.category === 'string' &&
        typeof x.summary === 'string',
    )
  ) {
    throw Error('Incomplete audit response');
  }
  const serious = data.issues.some((x) => x.severity !== 'minor');
  if (serious !== data.needsMdRepair) throw Error('Conflicting audit findings');
  return data;
}

/** Persist the estimate before sending. Keep the reservation on ambiguous failure
 * or restart. This bounds local estimates, not the provider invoice. */
export function reserve(state, maximum, estimate, persist) {
  if (
    ![state.totalUsd, maximum, estimate].every((x) => Number.isFinite(x) && x >= 0) ||
    estimate <= 0 ||
    state.totalUsd + estimate > maximum
  ) {
    throw Error('Insufficient audit budget');
  }
  state.totalUsd += estimate;
  persist();
  return (actual) => {
    if (!Number.isFinite(actual) || actual < 0) throw Error('Invalid usage');
    state.totalUsd = Math.max(0, state.totalUsd - estimate) + actual;
    persist();
  };
}
