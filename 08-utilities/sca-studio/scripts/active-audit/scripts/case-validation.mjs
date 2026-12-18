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

const escapeRegExp = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TIME_UNIT = String.raw`(?:second|minute|hour|day|week|month|year)s?`;
const NUMBER_WORD = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an|few|several|couple of)`;
const DAY = String.raw`(?:mon|tues|wednes|thurs|fri|satur|sun)day`;
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const CHRONOLOGY_RE = new RegExp(
  [
    String.raw`\b${NUMBER_WORD}[\s-]+${TIME_UNIT}\b`,
    String.raw`\b${DAY}\b`,
    String.raw`\b${MONTH}\b`,
    String.raw`\b(?:same|next|last|this|that)[\s-]+(?:day|night|morning|afternoon|evening|week|weekend|month|year)\b`,
    String.raw`\b(?:today|tonight|tomorrow|yesterday|currently|recently|previously|initially|soon|later|earlier|since|until|before|after|within|ago|daily|nightly|weekly|monthly|annually|at present)\b`,
  ].join('|'),
  'gi',
);
const NEGATION_RE =
  /\b(?:no longer|no|not|never|none|nothing|nobody|neither|nor|without|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|shouldn't|wouldn't|couldn't|mustn't|needn't|denies|denied|negative|nil|refuses|refused|avoids|avoid|stop|stopped|withhold|withheld|unlikely|ruled out|free of)\b/gi;
const NUMBER_WORDS = new Map([
  ['one', '1'],
  ['two', '2'],
  ['three', '3'],
  ['four', '4'],
  ['five', '5'],
  ['six', '6'],
  ['seven', '7'],
  ['eight', '8'],
  ['nine', '9'],
  ['ten', '10'],
  ['eleven', '11'],
  ['twelve', '12'],
  ['a', '1'],
  ['an', '1'],
]);

function chronologySignature(text) {
  return (String(text || '').match(CHRONOLOGY_RE) || [])
    .map((token) => {
      let value = token
        .toLowerCase()
        .replace(/[–—]/g, '-')
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      value = value.replace(
        /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an)\b/g,
        (word) => NUMBER_WORDS.get(word) || word,
      );
      return value;
    })
    .sort();
}

function negationSignature(text) {
  return (String(text || '').match(NEGATION_RE) || [])
    .map((token) =>
      token
        .toLowerCase()
        .replace(/[’]/g, "'")
        .replace(/^can't$/, 'cannot')
        .replace(/^won't$/, 'will not')
        .replace(/^don't$/, 'do not')
        .replace(/^doesn't$/, 'does not')
        .replace(/^didn't$/, 'did not')
        .replace(/^isn't$/, 'is not')
        .replace(/^aren't$/, 'are not')
        .replace(/^wasn't$/, 'was not')
        .replace(/^weren't$/, 'were not')
        .replace(/^hasn't$/, 'has not')
        .replace(/^haven't$/, 'have not')
        .replace(/^hadn't$/, 'had not')
        .replace(/^shouldn't$/, 'should not')
        .replace(/^wouldn't$/, 'would not')
        .replace(/^couldn't$/, 'could not')
        .replace(/^mustn't$/, 'must not')
        .replace(/^needn't$/, 'need not'),
    )
    .sort();
}

const UNIT_RE =
  /(?:mmol\/mol|mmol\/l|mg\/dl|mg|mcg|µg|ug|ml|units?|milligrams?|micrograms?|millilitres?)\b|%/gi;

function unitSignature(text) {
  return (String(text || '').match(UNIT_RE) || []).map((token) => token.toLowerCase()).sort();
}

function sectionBody(markdown, number) {
  const source = String(markdown || '');
  const start = source.search(new RegExp(`^## ${number}\\.\\s+`, 'm'));
  if (start < 0) return '';
  const rest = source.slice(start);
  const next = rest.slice(1).search(/^## [1-5]\.\s+/m);
  return (next >= 0 ? rest.slice(0, next + 1) : rest).replace(/\s+/g, ' ').trim();
}

/** Flag only review signals, never an automatic pass. Number preservation
 * cannot catch a changed timeline ("same day" -> "one week later") or a
 * changed negation. Units and Section 4 guidance are compared separately. */
export function reviewRiskFlags(original, candidate) {
  const flags = [];
  if (
    JSON.stringify(chronologySignature(original)) !== JSON.stringify(chronologySignature(candidate))
  ) {
    flags.push('chronology_changed');
  }
  if (
    JSON.stringify(negationSignature(original)) !== JSON.stringify(negationSignature(candidate))
  ) {
    flags.push('negation_changed');
  }
  if (JSON.stringify(unitSignature(original)) !== JSON.stringify(unitSignature(candidate))) {
    flags.push('unit_changed');
  }
  if (sectionBody(original, 4) !== sectionBody(candidate, 4)) {
    flags.push('learning_section_changed');
  }
  return flags;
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

/** Distinguish an explicit v3 object from an unversioned v3-shaped overlay and
 * a legacy voice-only overlay. The live overlay directory is not proof of v3. */
export function overlayKind(overlay) {
  if (!overlay || typeof overlay !== 'object' || Array.isArray(overlay)) return 'none';
  const v3Shape = Boolean(overlay.character || overlay.agenda);
  if (overlay.version === 3 && v3Shape) return 'v3';
  if (v3Shape) return 'unversioned-v3';
  if (overlay.voiceTone || overlay.speechStyle) return 'legacy';
  return 'unknown';
}

function overlayFields(overlay) {
  const ch = overlay.character || {};
  const ag = overlay.agenda || {};
  const list = [
    ['voiceTone', overlay.voiceTone],
    ['baselineEmotion', ch.baselineEmotion],
    ['communicationStyle', ch.communicationStyle],
    ['healthLiteracy', ch.healthLiteracy],
    ['personalValues', Array.isArray(ch.personalValues) ? ch.personalValues.join('; ') : ''],
    ['reasonForCalling', ag.reasonForCalling],
    ['personalExplanation', ag.personalExplanation],
    ['desiredOutcome', ag.desiredOutcome],
    ['competingPriority', ag.competingPriority],
    [
      'emotionalBehaviour',
      overlay.emotionalBehaviour && typeof overlay.emotionalBehaviour === 'object'
        ? Object.entries(overlay.emotionalBehaviour)
            .map(([key, value]) => `${key}: ${value}`)
            .join('; ')
        : '',
    ],
    ['naturalCues', Array.isArray(overlay.naturalCues) ? overlay.naturalCues.join('; ') : ''],
    [
      'questionThemes',
      Array.isArray(overlay.questionThemes) ? overlay.questionThemes.join('; ') : '',
    ],
    [
      'disclosureQuestioning',
      Array.isArray(overlay.disclosure?.onRelevantQuestioning)
        ? overlay.disclosure.onRelevantQuestioning.join('; ')
        : '',
    ],
    [
      'disclosureDevelopment',
      Array.isArray(overlay.disclosure?.onRelevantDevelopment)
        ? overlay.disclosure.onRelevantDevelopment
            .map((item) => `${item?.trigger || ''}: ${item?.concern || ''}`)
            .join('; ')
        : '',
    ],
    [
      'decisions',
      Array.isArray(overlay.decisions)
        ? overlay.decisions
            .map((item) =>
              Object.values(item || {})
                .flat()
                .join(' '),
            )
            .join('; ')
        : '',
    ],
  ];
  return list
    .map(([field, value]) => [field, String(value || '').trim()])
    .filter(([, value]) => value);
}

function callerClause(overlay) {
  const desc = overlayFields(overlay)
    .map(([, value]) => value)
    .join('. ');
  const self = desc.match(/\byou are\b[^.\n]{0,160}/i);
  const clause = self ? self[0] : desc;
  return {
    desc,
    clause: clause.split(
      /\b(?:about|regarding|concerning|whose|for|with|of|calling|speaking|on behalf of)\b/i,
    )[0],
  };
}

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

  const fields = overlayFields(overlay);
  for (const [k, v] of fields) {
    if (BANNED_OVERLAY_RE.test(v)) {
      errors.push(`Overlay ${k} contains banned terse/legacy instruction`);
    }
    if (
      /\byou are (?:the |a |an )?(?:GP|doctor|clinician|nurse|examiner)\b|\bas an ai\b/i.test(v)
    ) {
      errors.push(`Overlay ${k} describes a clinician or AI instead of the caller`);
    }
  }

  // Caller identity guard for both self-calling patients and proxies. Use the
  // parsed caller gender/relationship and explicit self-identification, not a
  // guess from the caller's name. Relationship words after "of/about/for" are
  // not the speaker's own gender.
  const { desc, clause } = callerClause(overlay);
  const femaleCue =
    /\b(?:mother|mum|mummy|wife|sister|daughter|woman|female|lady|girl|mrs|ms|miss|grandmother|aunt)\b/i;
  const maleCue =
    /\b(?:father|dad|daddy|husband|brother|son|man|male|gentleman|boy|mr|grandfather|uncle)\b/i;
  const female = femaleCue.test(clause);
  const male = maleCue.test(clause);
  if (parsed?.gender === 'f' && male && !female) {
    errors.push(
      `Overlay describes a male speaker for the female caller (${parsed.callerName || 'caller'})`,
    );
  }
  if (parsed?.gender === 'm' && female && !male) {
    errors.push(
      `Overlay describes a female speaker for the male caller (${parsed.callerName || 'caller'})`,
    );
  }
  const patientName = String(parsed?.patientName || '').trim();
  const callerName = String(parsed?.callerName || '').trim();
  if (
    parsed?.isProxy &&
    patientName &&
    callerName &&
    patientName.toLowerCase() !== callerName.toLowerCase()
  ) {
    const patientFirst = patientName.split(/\s+/)[0];
    const callerFirst = callerName.split(/\s+/)[0];
    const selfFull = new RegExp(
      `\\byou are (?:mrs?\\.? |ms |miss |dr )?${escapeRegExp(patientName)}\\b`,
      'i',
    );
    const selfFirst =
      patientFirst.toLowerCase() !== callerFirst.toLowerCase()
        ? new RegExp(`\\byou are (?:mrs?\\.? |ms |miss |dr )?${escapeRegExp(patientFirst)}\\b`, 'i')
        : null;
    if (selfFull.test(desc) || selfFirst?.test(desc)) {
      errors.push(`Overlay identifies the patient as the speaker for proxy caller (${callerName})`);
    }
  }

  return { ok: errors.length === 0, errors };
}

const META_LEAK_RE =
  /\b(?:as an ai|language model|actor brief|role-?play|marking scheme|examiner|system prompt|stage direction|let me think|alright,?\s+let me)\b/i;
const STAGE_DIRECTION_RE =
  /\*[^*\n]+\*|(?:^|\s)[\[(][^\])\n]{0,40}\b(?:sigh|laugh|smil|paus|hesitat|whisper|cry|sob|chuckl|clear|angry|upset|frustrat|calm|soft|warm|nervous|anxiet|anxious|beat|silence|acting|stage)\w*[^\])\n]{0,40}[\])](?=\s|$|[.,!?])/i;
const CLINICIAN_SPEECH_RE =
  /\b(?:I(?:'m| am) (?:your |the )?(?:GP|doctor|clinician|nurse)|as your (?:GP|doctor)|let me (?:examine|take a history|check)|I(?:'ll| will) (?:prescribe|refer you|examine you)|from a clinical perspective)\b/i;
const SPEAKER_LABEL_RE =
  /^\s*(?:(?:The\s+)?(?:Patient|Caller|Doctor|GP|Nurse|Examiner|Actor|Roleplay|System)|Dr\.?\s+[A-Z][a-z]+|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s*:/im;

/** Validate both smoke turns. A warning is never accepted as a pass by the
 * worker; it forces manual review. */
export function validateSmokeReplies(r1, r2, parsed) {
  const issues = [];
  const names = [parsed?.callerName, parsed?.patientName]
    .map(
      (name) =>
        String(name || '')
          .trim()
          .split(/\s+/)[0],
    )
    .filter(Boolean);
  const checkOne = (label, txt) => {
    const t = String(txt || '').trim();
    const words = t.split(/\s+/).filter(Boolean).length;
    if (!t || words < 4) issues.push(`${label}: empty or too short (${words} words)`);
    if (words > 220) issues.push(`${label}: overly long monologue (${words} words)`);
    if (META_LEAK_RE.test(t)) issues.push(`${label}: AI preamble or meta-leakage`);
    if (STAGE_DIRECTION_RE.test(t)) issues.push(`${label}: stage directions or speaker label`);
    if (SPEAKER_LABEL_RE.test(t)) issues.push(`${label}: stage directions or speaker label`);
    for (const name of names) {
      if (new RegExp(`^\\s*${escapeRegExp(name)}\\s*:`, 'im').test(t)) {
        issues.push(`${label}: stage directions or speaker label`);
        break;
      }
    }
    if (CLINICIAN_SPEECH_RE.test(t)) issues.push(`${label}: spoke as GP/clinician`);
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
