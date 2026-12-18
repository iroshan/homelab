/** Interpret Vertex generateContent responses without network access.
 * Incomplete, blocked or malformed provider results are never successful. */

export function estimateTokenUsd(model, inputTokens, outputTokens) {
  const name = String(model || '').toLowerCase();
  const rates = name.includes('3.1-pro') || name.includes('pro') ? [2.0, 12.0] : [0.75, 3.75];
  return (inputTokens * rates[0] + outputTokens * rates[1]) / 1e6;
}

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

/** Return only non-thought text. Thought summaries are not the requested
 * Markdown or JSON and must never be treated as a completed answer. */
export function extractAnswerText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('')
    .trim();
}

export function extractProviderUsage(payload) {
  const usage = payload?.usageMetadata;
  if (!Number.isFinite(usage?.promptTokenCount) || !Number.isFinite(usage?.candidatesTokenCount)) {
    return null;
  }
  const inputTokens = usage.promptTokenCount;
  const outputTokens = Math.max(
    usage.candidatesTokenCount + (usage.thoughtsTokenCount || 0),
    (usage.totalTokenCount || 0) - inputTokens,
  );
  return {
    inputTokens,
    outputTokens,
    totalTokens: Number.isFinite(usage.totalTokenCount) ? usage.totalTokenCount : null,
  };
}

/** Classify a generateContent payload. `ok` is true only for a STOP response
 * with real answer text and complete usage. Caller may settle `usage` before
 * failing so actual spend is not lost when a partial response was billed. */
export function interpretVertexResponse(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, code: 'provider_malformed_response', reason: 'not_object' };
  }
  const finishReason = payload?.candidates?.[0]?.finishReason ?? null;
  const usage = extractProviderUsage(payload);
  const text = extractAnswerText(payload);
  const blockReason = payload?.promptFeedback?.blockReason;
  if (blockReason) {
    return {
      ok: false,
      code: 'provider_blocked',
      reason: String(blockReason).toLowerCase(),
      finishReason,
      usage,
    };
  }
  if (!finishReason) {
    return {
      ok: false,
      code: 'provider_incomplete',
      reason: 'missing_finish_reason',
      finishReason: null,
      usage,
    };
  }
  if (finishReason !== 'STOP') {
    return {
      ok: false,
      code: BLOCKED_FINISH_REASONS.has(finishReason) ? 'provider_blocked' : 'provider_incomplete',
      reason: String(finishReason).toLowerCase(),
      finishReason,
      usage,
    };
  }
  if (!text) {
    return {
      ok: false,
      code: 'provider_empty',
      reason: 'empty_text',
      finishReason,
      usage,
    };
  }
  if (!usage) {
    return {
      ok: false,
      code: 'provider_usage_missing',
      reason: 'missing_usage',
      finishReason,
      usage: null,
    };
  }
  return {
    ok: true,
    text,
    finishReason,
    usage,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
  };
}

export function classifyFetchError(error) {
  const name = String(error?.name || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  if (
    name.includes('timeout') ||
    name.includes('abort') ||
    /timed out|timeout|aborted/.test(message)
  ) {
    return 'provider_timeout';
  }
  return 'provider_network';
}

export function classifyHttpStatus(status) {
  if (status === 429) return 'provider_rate_limited';
  if (status === 401 || status === 403) return 'provider_auth';
  return 'provider_http';
}
