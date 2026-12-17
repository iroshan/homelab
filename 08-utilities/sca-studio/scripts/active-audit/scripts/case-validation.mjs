import { parseCaseMarkdown, markingSchedule } from '../studio/core.mjs';

// --- Deterministic Case Validator ---
// Match unresolved fields, not dated entries, punctuation or a completed severity scale.
export const PLACEHOLDER_RE =
  /\[\s*(?:(?:insert|todo|tbd|blank)\b[^\]]*|(?:name|date|age|value|bp|hr)\s*:?\s*)\]|_{3,}|\bTBD\b|:\s*,\s*(?:your|pulse|hr|bp|sats|temp)|,\s*,/gi;

// Only the first self-description refers to the speaker. Later mentions can
// describe relatives, the patient of a proxy caller or another clinician.
export function selfDescription(summary) {
  return (summary.match(/\byou are\b[^.\n]{0,120}/i)?.[0] || '').split(
    /\b(?:about|regarding|concerning|whose|your|his|her|their|for)\b/i,
  )[0];
}

export function validateCaseMd(file, md, origParsed = null, origRaw = '') {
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
    // A model may propose prose edits, never silently change the scoring contract.
    for (const key of ['patientName', 'callerName', 'gender', 'modality', 'rubric', 'references']) {
      if (parsed[key] !== origParsed[key]) errors.push('Protected field changed: ' + key);
    }
    const numbers = (source) => source.match(/[-+]?\d+(?:[.,]\d+)?/g) || [];
    if (JSON.stringify(numbers(md)) !== JSON.stringify(numbers(origRaw))) {
      errors.push('Numeric facts require manual comparison');
    }
    const origHeader = String(origRaw || '').split(/^## [1-5]\./m)[0] || '';
    const hadExplicitMod = /\*\*Consultation:\*\*\s*(?:Telephone|Phone|Video)/i.test(origHeader);
    if (origParsed.playable && hadExplicitMod && parsed.modality !== origParsed.modality) {
      errors.push(`Modality drifted from ${origParsed.modality} to ${parsed.modality}`);
    }
    const origSec1Imgs = (origParsed.briefImages || []).map((x) => x.file).sort();
    const newSec1Imgs = (parsed.briefImages || []).map((x) => x.file).sort();
    if (JSON.stringify(origSec1Imgs) !== JSON.stringify(newSec1Imgs)) {
      errors.push(
        `Section 1 images mismatch: expected [${origSec1Imgs.join(',')}], got [${newSec1Imgs.join(',')}]`,
      );
    }
    const origSec5Imgs = (origParsed.refImages || []).map((x) => x.file).sort();
    const newSec5Imgs = (parsed.refImages || []).map((x) => x.file).sort();
    if (JSON.stringify(origSec5Imgs) !== JSON.stringify(newSec5Imgs)) {
      errors.push(
        `Section 5 images mismatch: expected [${origSec5Imgs.join(',')}], got [${newSec5Imgs.join(',')}]`,
      );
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
    errors.push(
      'Section 1 missing required headings (Past Medical History / Medication History / Medical Notes & Reason for Consultation).',
    );
  } else if (idxPmh > idxNotes || idxMed > idxNotes) {
    errors.push(
      'PMH or Medication History appeared below Medical Notes & Reason for Consultation.',
    );
  }

  // Section 2 checks
  const a = parsed.actor || '';
  if (!/^### Role Summary\s*$/im.test(a)) errors.push('Section 2 missing ### Role Summary');
  if (!/^### Opening Sentence\s*$/im.test(a)) errors.push('Section 2 missing ### Opening Sentence');
  if (!/^### Open History\s*$/im.test(a)) errors.push('Section 2 missing ### Open History');
  if (!/^### History if Asked\s*$/im.test(a)) errors.push('Section 2 missing ### History if Asked');
  for (const h of ['Ideas', 'Concerns', 'Expectations']) {
    if (!new RegExp(`^${h}\\s*$`, 'im').test(a))
      errors.push(`Section 2 missing standalone "${h}" heading`);
  }
  if (!/^How to React:?\s*$/im.test(a))
    errors.push('Section 2 missing standalone "How to React:" heading');
  const openText =
    a
      .split(/^### Opening Sentence\s*$/im)[1]
      ?.split(/^### /m)[0]
      ?.trim() || '';
  if (!openText || openText.length < 8) errors.push('Opening Sentence is empty.');

  // Section 3 checks
  try {
    const sched = markingSchedule(parsed);
    for (const d of [1, 2, 3]) {
      const domCrit = sched.criteria.filter((k) => k.domain === d);
      if (domCrit.length < 2) errors.push(`Domain ${d} has <2 criteria`);
      if (domCrit.some((k) => k.source === 'studio-general'))
        errors.push(`Domain ${d} fell back to studio-general`);
    }
  } catch (e) {
    errors.push(`markingSchedule failed: ${e.message}`);
  }

  // Placeholder checks
  const phMatches = (b + '\n' + a).match(PLACEHOLDER_RE);
  if (phMatches && phMatches.length) {
    errors.push(
      `Placeholder/blank-field text detected: ${[...new Set(phMatches)].slice(0, 4).join(' | ')}`,
    );
  }

  // Voice & caller gender consistency check
  const roleSummary = a.split(/^### Role Summary\s*$/im)[1]?.split(/^### /m)[0] || '';
  const explicitFemaleRole =
    /\bYou are\b[^.\n]{0,120}\b(?:female|woman|mother|mum|wife|daughter|sister)\b/i.test(
      selfDescription(roleSummary),
    );
  const explicitMaleRole =
    /\bYou are\b[^.\n]{0,120}\b(?:male|man|father|dad|husband|son|brother)\b/i.test(
      selfDescription(roleSummary),
    );
  if (explicitFemaleRole && !explicitMaleRole && parsed.gender !== 'f') {
    errors.push(
      `Caller gender/voice mismatch: Role Summary is female but parsed gender=${parsed.gender} voice=${parsed.voice}`,
    );
  }
  if (explicitMaleRole && !explicitFemaleRole && parsed.gender !== 'm') {
    errors.push(
      `Caller gender/voice mismatch: Role Summary is male but parsed gender=${parsed.gender} voice=${parsed.voice}`,
    );
  }

  return { ok: errors.length === 0, parsed, errors };
}

// --- Deterministic v3 Overlay Validator ---
const BANNED_OVERLAY_RE =
  /\b(?:short\s+turn|brief\s+turn|terse|clipped|1[-–]2\s+sentences|one\s+sentence|concise\s+answers|warm\s*up\s*if|agree\s+if)\b/i;

export function validateV3Overlay(overlay, parsed) {
  const errors = [];
  if (!overlay || typeof overlay !== 'object')
    return { ok: false, errors: ['Overlay is not an object'] };
  const ch = overlay.character || {};
  const ag = overlay.agenda || {};
  if (!String(ch.baselineEmotion || '').trim()) errors.push('Missing character.baselineEmotion');
  if (!String(ch.communicationStyle || '').trim())
    errors.push('Missing character.communicationStyle');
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
  const isSelfPatient =
    /\(patient\)/i.test(sw) &&
    !/\b(?:calling\s+(?:regarding|about|for)|mother|father|husband|wife|son|daughter|carer|nurse|paramedic|pharmacist)\b/i.test(
      sw,
    );
  if (isSelfPatient) {
    const desc =
      `${overlay.voiceTone || ''} ${ch.baselineEmotion || ''} ${ch.communicationStyle || ''}`.split(
        /\b(?:about|regarding|whose|for her|for his|with her|with his)\b/i,
      )[0];
    if (parsed.gender === 'f' && /\b(?:husband|father|dad|male|gentleman|boy|man)\b/i.test(desc)) {
      errors.push(`Overlay describes male speaker for female patient (${parsed.callerName})`);
    }
    if (parsed.gender === 'm' && /\b(?:mother|mum|wife|female|woman|lady|girl)\b/i.test(desc)) {
      errors.push(`Overlay describes female speaker for male patient (${parsed.callerName})`);
    }
  }

  return { ok: errors.length === 0, errors };
}
