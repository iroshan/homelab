// Pure ESM helpers for SCA Studio's low-cost Gemini Flash / Flash-Lite coaching tools:
// 1. Calm Structure & 6-Min Hinge Radar (Guided / Learning mode only, non-spoiler)
// 2. 3-Minute Closed-Book Prescribing & NICE/MHRA Active-Recall Drill (No-BNF defence)
// 3. 45-Second "Say It Better" Micro-Drill (Finished case review)
// 4A. Spoiler-Free Pre-Case 1-Habit Focus Cue (Last-5 debriefs only)
// 4B. Plain-English Spoiler-Free Case Finder (Strictly excludes reserved mocks)

export const UK_2026_PRESCRIBING_TRAPS = [
  'NICE NG28 (Feb 2026): T2DM default initial therapy = modified-release metformin + SGLT2 inhibitor (titrated sequentially); triple therapy (+ SC semaglutide <=1mg) if ASCVD; never co-prescribe GLP-1/tirzepatide with DPP-4i.',
  'NICE/BTS/SIGN NG245 (Nov 2024): Asthma >=12y — NO SABA monotherapy; start ICS/formoterol AIR or MART alongside objective diagnostic confirmation.',
  'MHRA (Jun 2025) & NHSE TA1026 Year 2 (2026): Tirzepatide reduces oral contraceptive absorption (barrier/non-oral for 4 wks on start + every dose increase; washout >=1m tirzepatide, >=2m semaglutide); NHS Cohort 2 requires BMI >=35 (>=32.5 ethnic-adjusted) + >=4 of 5 comorbidities + wraparound care; no automatic private script takeover.',
  'CoSRH UKMEC 2025 & MHRA (7 Dec 2026): FSRH renamed CoSRH; no breastfeeding pause after single-dose UPA/LNG EC; very small meningioma risk extended to desogestrel & etonogestrel (contraindicated if current/past meningioma; advise not stopping abruptly without HCP review).',
  'BMS 2024 / NICE NG23 (Apr 2026): Unscheduled bleeding on HRT — USCP if 1 major or >=3 minor risk factors; urgent TVUS <=6 wks if >6m post-start, >3m post-change, prolonged/heavy, or 2 minor factors; otherwise adjust progestogen for 6m.',
  'UKHSA Immunisation (Jan 2026): MMRV replaces MMR at 12m + new 18m visit (DOB >=1 Jan 2025); Hib/MenC dropped (4th 6-in-1 at 18m); MenB 2nd dose moved to 12w; Shingrix extended to severely immunosuppressed >=18y; RSV in pregnancy >=28w & 75–79/at-risk; pneumococcal extended to homeless adults.',
  'MHRA (May & Oct 2026): Antidepressants/SSRIs — counsel at initiation, dose change, and review on suicidality AND persistent post-SSRI sexual dysfunction (PSSD) + crisis contacts. Finasteride/dutasteride — counsel on suicidality/psychiatric & sexual side effects (1mg hair loss & 5mg BPH).',
  'MHRA Isotretinoin (Jan 2026): Under-18 second independent prescriber requirement REMOVED; 2-page Acknowledgement of Risk Form + BAD video + mental health & sexual function monitoring.',
  'MHRA High-Risk Alerts (2024–2026): Topiramate PPP (enzyme inducer, contraindicated in migraine pregnancy); Valproate <55 2-specialist rule + male contraception/no sperm donation during + 3m post-stop; Mesalazine IIH warning (Dec 2025); Benzos/Z-drugs/gabapentinoids dependence/tapering (Jan 2026).',
  'Townsend v Epsom & St Helier (Mar 2026 Court of Appeal): DNACPR/withdrawal for adults lacking capacity is an MCA s.4 best-interests decision requiring family consultation; unresolved disputes after review, second opinion, and mediation must go to the Court of Protection.',
  'Assisted Dying (Sept 2026): Remains illegal under s.2(1) Suicide Act 1961; RCGP adopted neutrality (Mar 2025); explore distress, mood, capacity, and palliative care empathetically.',
  'Gender Dysphoria (2025–2026): Indefinite UK ban on under-18 puberty blockers; under-18 referrals go via local CAMHS/paediatrics (not direct tertiary); adult referrals enter a single national waiting list (Oct 2026).',
  'Private ADHD Shared Care (2025–2026): Voluntary non-core GP work; practices may decline safely on capacity/governance grounds while offering local NHS or Right to Choose referral.',
  'NICE NG73/NG112/NG209/NG248: Suspected endometriosis — offer GP TVUS even if exam normal (normal scan does not exclude); rUTI — consider vaginal oestrogen & methenamine hippurate before daily antibiotics; smoking — offer cytisine (25d) or varenicline; gambling — screen suicide risk & check aripiprazole.',
  'CKD NG203 / Lipids NG238 / NOGG / B12 NG239: CKD SGLT2i down to eGFR >=20 (even non-diabetic), refer if 5-yr KFRE >5%, skip QRISK & offer atorvastatin 20mg; secondary prevention target LDL <=2.0 or non-HDL <=2.6; IV zoledronic acid 1st-line post-hip fracture; oral B12 option if no malabsorption (IM immediately if neurological symptoms).',
  'Cancer Screening & NG12 (2025–2026): England cervical screening HPV-negative routine recall extended to 5 yrs (ages 25–64); bowel screening from age 50; symptomatic colorectal FIT >=10 ug/g triggers USCP; no population PSA screening.',
];

export function clipText(text, max = 160) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
}

export function extractLooseJson(raw) {
  const s = String(raw || '').trim();
  if (!s) throw Error('Empty AI response.');
  const stripped = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(stripped);
  } catch {}
  const firstObj = stripped.indexOf('{');
  const lastObj = stripped.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      return JSON.parse(stripped.slice(firstObj, lastObj + 1));
    } catch {}
  }
  const firstArr = stripped.indexOf('[');
  const lastArr = stripped.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    return JSON.parse(stripped.slice(firstArr, lastArr + 1));
  }
  throw Error('Could not parse JSON from AI response.');
}

// ---------- 1. Calm Structure & 6-Min Hinge Radar ----------

export const RADAR_PILLARS = ['patient', 'doctor', 'hinge', 'share', 'complete'];

export function buildRadarPrompt({ brief, criteriaSummary, transcript, elapsedSec, remSec }) {
  const mins = Math.floor(Math.max(0, Number(elapsedSec || 0)) / 60);
  const secs = Math.max(0, Number(elapsedSec || 0)) % 60;
  const rMins = Math.floor(Math.max(0, Number(remSec || 0)) / 60);
  const rSecs = Math.max(0, Number(remSec || 0)) % 60;
  return {
    instructions: [
      'You are a silent, non-spoiler MRCGP SCA clinical observer updating a 5-stage Master Structure radar for a GP trainee in Learning mode.',
      'Assess ONLY what the GP has already asked or explained in the transcript across their simple 5-step Master Structure:',
      '- patient: 1. Patient — broad opening invitation, heard story, impact, fears/concerns, expectations/hopes & cues before jumping into closed interrogation',
      '- doctor: 2. Doctor — signposted, focused diagnostic & red-flag questions passing the Utility Test (one question at a time)',
      '- hinge: 3. Hinge — stated working impression, key uncertainty/excluded danger, and urgency aloud',
      '- share: 4. Share — recommended Plan A + why, invited patient response/barrier, adapted safely',
      '- complete: 5. Complete — practical next steps (today, owner, when, results/follow-up, specific safety-net)',
      'Each pillar MUST be one of: "pending", "partial", "covered".',
      'STRICT ANTI-SPOILER RULES:',
      '- NEVER reveal hidden patient secrets, undisclosed diagnoses, or unasked answers.',
      '- nextFocus must be <= 18 words, plain text, non-spoiler, suggesting the single calmest next step in the 5-stage sequence.',
      '- hingeAlert: ONLY populate if elapsed time >= 5m45s AND both hinge and share are still "pending" (<= 22 words calm reminder to recap, state your impression, and move into your plan). Otherwise return "".',
      'Return ONLY valid JSON: {"pillars":{"patient":"pending|partial|covered","doctor":"...","hinge":"...","share":"...","complete":"..."},"nextFocus":"...","hingeAlert":"..."}',
    ].join('\n'),
    input: [
      `Elapsed: ${mins}m ${secs}s | Remaining: ${rMins}m ${rSecs}s`,
      '',
      'CANDIDATE BRIEF:',
      clipText(brief, 1800),
      '',
      'MARKING AREAS (observer awareness only — NEVER spoil):',
      clipText(criteriaSummary, 1600),
      '',
      'TRANSCRIPT SO FAR:',
      transcript || '(No turns yet.)',
    ].join('\n'),
  };
}

export function parseRadarResponse(raw, elapsedSec = 0) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const src = parsed.pillars && typeof parsed.pillars === 'object' ? parsed.pillars : parsed;
  const legacyMap = { patient: 'ice', doctor: 'redflags', share: 'plan', complete: 'safetynet' };
  const pillars = {};
  for (const key of RADAR_PILLARS) {
    const rawVal = src[key] ?? (legacyMap[key] ? src[legacyMap[key]] : '');
    const v = String(rawVal || '').trim().toLowerCase();
    pillars[key] = v === 'covered' || v === 'partial' || v === 'pending' ? v : 'pending';
  }
  const sec = Math.max(0, Math.round(Number(elapsedSec || 0)));
  let hingeAlert = '';
  if (sec >= 345 && pillars.hinge === 'pending' && pillars.share === 'pending') {
    hingeAlert = clipText(parsed.hingeAlert, 160) || '6:00 hinge — recap what they have told you, state your impression, and move into your plan.';
  }
  return {
    pillars,
    nextFocus: clipText(parsed.nextFocus, 140),
    hingeAlert,
    elapsedSec: sec,
    updatedAt: Date.now(),
  };
}

// ---------- 2. Closed-Book Prescribing & NICE/CKS 3-Min Drill ----------

export function buildRxDrillPrompt({ digestText = '', focus = 'mixed', dueCards = [], count = 5 } = {}) {
  const reused = Array.isArray(dueCards) ? dueCards.slice(0, 2) : [];
  const need = Math.max(1, Math.min(5, count - reused.length));
  const focusRule = focus === 'updates'
    ? 'Focus ALL questions on the 2024–2026 UK NICE, MHRA, UKHSA, CoSRH, and medico-legal updates listed below.'
    : focus === 'history'
      ? 'Focus primarily on the trainee’s recent debrief gaps, missed Domain 2 prescribing/referral/safety points, and weak stations below (supplement with 2024–2026 UK updates only if history is sparse).'
      : 'Blend BOTH: roughly half from the trainee’s recent debrief gaps/stations below (if available) and half from the 2024–2026 UK NICE/MHRA traps below.';
  const avoidList = reused.map(c => `- ${clipText(c.question, 100)}`).join('\n');
  return {
    instructions: [
      `You are a UK MRCGP SCA Examiner creating ${need} crisp, closed-book (no-BNF) active-recall flashcards for a GP registrar.`,
      focusRule,
      'Rules:',
      '- Every card must test a concrete UK primary-care prescribing, dose, counselling, investigation, referral, or medico-legal decision.',
      '- Keep stems concise (1–2 sentences), realistic, and UK NHS-authentic.',
      '- If any edge-case dose or threshold is uncertain, append [Verify BNF/CKS] rather than guessing.',
      '- sourceTag MUST be either "From your debriefs" or "2025–26 NICE/MHRA".',
      avoidList ? 'Do NOT duplicate these already-queued questions:\n' + avoidList : '',
      'Return ONLY valid JSON: {"cards":[{"category":"short topic","sourceTag":"From your debriefs|2025–26 NICE/MHRA","stem":"1-2 sentence scenario","question":"exact closed-book prompt","modelAnswer":"concise UK standard answer","examTrap":"1-sentence common trap","patientPhrase":"1-sentence natural UK GP phrasing to say to a patient","guidelineRef":"e.g. NICE NG28 (Feb 2026)"}]}',
    ].filter(Boolean).join('\n'),
    input: [
      'TRAINEE RECENT DEBRIEF DIGEST:',
      clipText(digestText || 'No debrief history yet.', 2400),
      '',
      '2024–2026 UK SCA PRESCRIBING & LEGAL REFERENCE PACK:',
      UK_2026_PRESCRIBING_TRAPS.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    ].join('\n'),
  };
}

function makeRxId(question, idx = 0) {
  const base = String(question || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return `rx-${base || 'card'}-${idx}`;
}

export function parseRxDrillCards(raw, dueCards = [], count = 5) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.cards) ? parsed.cards : []);
  const reused = (Array.isArray(dueCards) ? dueCards : []).slice(0, 2).map((c, i) => ({
    id: String(c.id || makeRxId(c.question, i)),
    category: clipText(c.category || 'Prescribing', 48),
    sourceTag: 'Spaced recall · Due',
    stem: clipText(c.stem, 320),
    question: clipText(c.question, 220),
    modelAnswer: clipText(c.modelAnswer, 520),
    examTrap: clipText(c.examTrap, 240),
    patientPhrase: clipText(c.patientPhrase, 240),
    guidelineRef: clipText(c.guidelineRef, 80),
    dueRepeat: true,
  })).filter(c => c.stem && c.question && c.modelAnswer);

  const seenQ = new Set(reused.map(c => c.question.toLowerCase()));
  const fresh = [];
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    if (!x || typeof x !== 'object') continue;
    const stem = clipText(x.stem, 320);
    const question = clipText(x.question, 220);
    const modelAnswer = clipText(x.modelAnswer, 520);
    if (!stem || !question || !modelAnswer) continue;
    if (seenQ.has(question.toLowerCase())) continue;
    seenQ.add(question.toLowerCase());
    fresh.push({
      id: makeRxId(question, i),
      category: clipText(x.category || 'Clinical management', 48),
      sourceTag: x.sourceTag === 'From your debriefs' ? 'From your debriefs' : '2025–26 NICE/MHRA',
      stem,
      question,
      modelAnswer,
      examTrap: clipText(x.examTrap, 240),
      patientPhrase: clipText(x.patientPhrase, 240),
      guidelineRef: clipText(x.guidelineRef, 80),
      dueRepeat: false,
    });
  }
  return [...reused, ...fresh].slice(0, Math.max(1, count));
}

export function buildRxCheckPrompt({ card, answer }) {
  return {
    instructions: [
      'You are a concise UK MRCGP SCA examiner grading a GP trainee’s closed-book prescribing/management answer.',
      'Grade strictly against UK NICE/MHRA standards and the model answer.',
      'verdict MUST be "pass" (safe and hits key points), "partial" (right direction but misses a key detail/dose/safety point), or "miss" (unsafe, outdated, or wrong).',
      'Return ONLY valid JSON: {"verdict":"pass|partial|miss","feedback":"1-2 crisp sentences","missingCritical":"single most important missing detail or empty string"}',
    ].join('\n'),
    input: [
      `STEM: ${clipText(card?.stem, 320)}`,
      `QUESTION: ${clipText(card?.question, 220)}`,
      `MODEL UK STANDARD: ${clipText(card?.modelAnswer, 520)}`,
      card?.examTrap ? `EXAM TRAP: ${clipText(card.examTrap, 240)}` : '',
      '',
      `TRAINEE ANSWER: ${clipText(answer, 600)}`,
    ].filter(Boolean).join('\n'),
  };
}

export function parseRxCheckResponse(raw) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const v = String(parsed.verdict || '').trim().toLowerCase();
  return {
    verdict: v === 'pass' || v === 'partial' || v === 'miss' ? v : 'partial',
    feedback: clipText(parsed.feedback, 280) || 'Compare your answer with the UK standard below.',
    missingCritical: clipText(parsed.missingCritical, 180),
  };
}

export function mergeRxDeck(existingDeck, card, outcome, now = Date.now()) {
  const list = Array.isArray(existingDeck) ? existingDeck.map(x => ({ ...x })) : [];
  if (!card || !card.question) return list;
  const normQ = String(card.question).trim().toLowerCase();
  const idx = list.findIndex(x => (card.id && x.id === card.id) || String(x.question || '').trim().toLowerCase() === normQ);
  const DAY = 24 * 3600 * 1000;

  if (outcome === 'got') {
    if (idx === -1) return list;
    const prev = list[idx];
    if ((prev.streak || 0) >= 1) {
      list.splice(idx, 1);
    } else {
      list[idx] = { ...prev, streak: 1, lastReviewedAt: now, dueAt: now + 3 * DAY };
    }
    return list;
  }

  const prev = idx >= 0 ? list[idx] : null;
  const entry = {
    id: String(prev?.id || card.id || makeRxId(card.question, list.length)),
    category: clipText(card.category || prev?.category || 'Prescribing', 48),
    stem: clipText(card.stem || prev?.stem, 320),
    question: clipText(card.question || prev?.question, 220),
    modelAnswer: clipText(card.modelAnswer || prev?.modelAnswer, 520),
    examTrap: clipText(card.examTrap || prev?.examTrap, 240),
    patientPhrase: clipText(card.patientPhrase || prev?.patientPhrase, 240),
    guidelineRef: clipText(card.guidelineRef || prev?.guidelineRef, 80),
    streak: 0,
    misses: outcome === 'missed' ? (prev?.misses || 0) + 1 : (prev?.misses || 0),
    lastReviewedAt: now,
    dueAt: outcome === 'missed' ? now : now + DAY,
  };
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);

  if (list.length > 40) {
    list.sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
    return list.slice(0, 40);
  }
  return list;
}

// ---------- 3. 45-Second "Say It Better" Micro-Drill ----------

export function buildMicroDrillStartPrompt({ brief, actor, criteriaSummary, transcript, reportSummary }) {
  return {
    instructions: [
      'You are an experienced UK MRCGP SCA examiner setting up a focused 45-second "Say It Better" micro-drill for a finished practice station.',
      'Identify the SINGLE highest-mark 45-second moment the trainee missed, rushed, or phrased awkwardly (prioritise safety gaps, weighted Domain 2 prescribing/referral/safety-netting, the 6-minute transition, or high-friction communication).',
      'Write a realistic 1–2 sentence in-character UK patient cue that puts the GP right back in that exact hot seat, plus 3 crisp must-hit items for their 45-second response.',
      'Return ONLY valid JSON: {"momentTitle":"short title <=60 chars","domain":"Data Gathering|Clinical Management|Relating to Others","whyItMatters":"1 crisp sentence","whatYouSaid":"brief quote or Not covered in time","patientCue":"1-2 sentence in-character UK patient line","mustHit":["item 1","item 2","item 3"]}',
    ].join('\n'),
    input: [
      'CANDIDATE BRIEF:',
      clipText(brief, 1400),
      '',
      'ACTOR CONTEXT:',
      clipText(actor, 1000),
      '',
      'MARKING CRITERIA:',
      clipText(criteriaSummary, 1400),
      '',
      'SAVED DEBRIEF SUMMARY:',
      clipText(reportSummary, 1400),
      '',
      'TRANSCRIPT:',
      clipText(transcript, 4500),
    ].join('\n'),
  };
}

export function parseMicroDrillStart(raw) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const mustHit = Array.isArray(parsed.mustHit)
    ? parsed.mustHit.map(x => clipText(x, 110)).filter(Boolean).slice(0, 4)
    : [];
  if (!mustHit.length) {
    mustHit.push('Acknowledge the patient’s concern clearly', 'State the safe UK clinical plan in plain English', 'Give specific safety-netting and follow-up');
  }
  const dom = String(parsed.domain || '').trim();
  const domain = ['Data Gathering', 'Clinical Management', 'Relating to Others'].includes(dom) ? dom : 'Clinical Management';
  return {
    momentTitle: clipText(parsed.momentTitle, 80) || 'Key 45-second phrasing moment',
    domain,
    whyItMatters: clipText(parsed.whyItMatters, 200) || 'Closing this moment cleanly protects marks in the weighted management and communication domains.',
    whatYouSaid: clipText(parsed.whatYouSaid, 180) || 'Not covered in time',
    patientCue: clipText(parsed.patientCue, 260) || 'Doctor, I’m still not really clear on what happens next or what I should look out for.',
    mustHit,
  };
}

export function buildMicroDrillGradePrompt({ drill, response, round = 1, criteriaSummary = '' }) {
  return {
    instructions: [
      'You are a warm, sharp UK MRCGP SCA examiner grading a trainee’s 45-second spoken/typed retry.',
      'Assess their response against each mustHit item plus natural, empathetic UK GP phrasing.',
      'verdict MUST be "nailed" (hits all key points naturally), "closer" (better, 1 gap left), or "retry" (misses core safety/clinical point).',
      'modelWording must be 2–3 natural spoken British English sentences the trainee can literally say out loud in the exam.',
      'followUpCue: if round === 1, provide a short realistic 1-sentence patient pushback/follow-up question for an optional Round 2; if round >= 2, return "".',
      'Return ONLY valid JSON: {"verdict":"nailed|closer|retry","checklist":[{"item":"...","hit":true}],"coachNote":"2 crisp sentences (1 win + 1 exact tweak)","modelWording":"2-3 natural UK GP sentences","followUpCue":"1-sentence pushback or empty string"}',
    ].join('\n'),
    input: [
      `MOMENT: ${clipText(drill?.momentTitle, 80)} (${drill?.domain || 'Clinical Management'})`,
      `PATIENT CUE: ${clipText(drill?.patientCue, 260)}`,
      `MUST-HIT ITEMS:\n${(drill?.mustHit || []).map((x, i) => `${i + 1}. ${x}`).join('\n')}`,
      `ROUND: ${round}`,
      criteriaSummary ? `CASE CRITERIA CONTEXT:\n${clipText(criteriaSummary, 900)}` : '',
      '',
      `TRAINEE 45-SEC RESPONSE:\n${clipText(response, 1500)}`,
    ].filter(Boolean).join('\n'),
  };
}

export function parseMicroDrillGrade(raw, drill = null) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const v = String(parsed.verdict || '').trim().toLowerCase();
  const rawList = Array.isArray(parsed.checklist) ? parsed.checklist : [];
  const checklist = rawList.length
    ? rawList.map(x => ({ item: clipText(x?.item, 120), hit: Boolean(x?.hit) })).filter(x => x.item).slice(0, 5)
    : (drill?.mustHit || []).map(item => ({ item: clipText(item, 120), hit: v === 'nailed' }));
  return {
    verdict: v === 'nailed' || v === 'closer' || v === 'retry' ? v : 'closer',
    checklist,
    coachNote: clipText(parsed.coachNote, 320) || 'Good effort — tighten the phrasing and compare with the model wording below.',
    modelWording: clipText(parsed.modelWording, 420),
    followUpCue: clipText(parsed.followUpCue, 200),
  };
}

// ---------- 4A. Spoiler-Free Pre-Case 1-Habit Focus Cue ----------

export function preCaseCueFingerprint(sessions) {
  const ended = (sessions || []).filter(s => s?.stage === 'ended' && s.id && s.file && s.report);
  if (!ended.length) return '';
  return 'v2|' + ended.slice(-5).map(s => [
    s.id,
    s.report?.version || 0,
    s.report?.safetyId ?? '',
    s.report?.globalJudgement || s.report?.overallBand || '',
  ].join(':')).join('|');
}

export function buildPreCaseCuePrompt(digestText) {
  // CRITICAL: NEVER pass upcoming station brief, title, or diagnosis here.
  return {
    instructions: [
      'You are an MRCGP SCA coach giving a GP registrar ONE spoiler-free behavioural habit to focus on in their upcoming consultation, based ONLY on their last 5 debriefs.',
      'The trainee uses a simple 5-step Master Structure: 1. PATIENT -> 2. DOCTOR -> 3. HINGE -> 4. SHARE -> 5. COMPLETE.',
      'Rules:',
      '- You do NOT know what the next case is. Give a universal consultation habit targeting their biggest recurring mark-loser — prioritising recurring structure/questioning leaks (e.g. hearing 1. PATIENT before closed questions, signposting before 2. DOCTOR questions, avoiding scattergun questions via the Utility Test, 6:00 Hinge pivot, avoiding late history loops) alongside safety-netting or prescribing clarity.',
      '- headline: <= 8 words, punchy imperative.',
      '- target: 1–2 crisp actionable sentences (<= 35 words).',
      '- focusTag: one of "Structure", "Pacing", "Prescribing", "Safety-netting", "Communication", "Data gathering".',
      'Return ONLY valid JSON: {"headline":"...","target":"...","focusTag":"..."}',
    ].join('\n'),
    input: `RECENT 5-DEBRIEF EVIDENCE:\n${clipText(digestText, 2200)}`,
  };
}

export function parsePreCaseCue(raw, analysedCount = 0, fingerprint = '') {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const allowedTags = ['Structure', 'Pacing', 'Prescribing', 'Safety-netting', 'Communication', 'Data gathering'];
  const tag = allowedTags.includes(parsed.focusTag) ? parsed.focusTag : 'Structure';
  return {
    headline: clipText(parsed.headline, 72) || 'Pivot to management by 6:00',
    target: clipText(parsed.target, 220) || 'Summarise by minute 5:30 and name two specific red flags with an exact review timeframe.',
    focusTag: tag,
    analysedCount: Number(analysedCount || 0),
    fingerprint: String(fingerprint || ''),
    createdAt: Date.now(),
  };
}

// ---------- 4B. Plain-English Spoiler-Free Case Finder ----------

export function buildCaseFinderPrompt({ query, catalog }) {
  const safeCatalog = (catalog || []).filter(c => c && c.playable !== false && !c.plan?.mock);
  const lines = safeCatalog.map(c => {
    const rank = c.plan?.rank ? `#${c.plan.rank}` : '-';
    const mod = c.telephone ? 'telephone' : 'video';
    const grp = c.group || '';
    const ch = c.challenge || '';
    const diff = c.difficulty || '';
    const topic = c.topic || c.file.replace(/_/g, ' ').replace(/\.md$/, '');
    return `${c.file} | S${c.number || '?'} | ${rank} | ${mod} | ${grp} | ${ch} | ${diff} | ${topic}`;
  });
  return {
    instructions: [
      'You are a spoiler-free MRCGP SCA station matcher. The trainee will describe in plain English what kind of station they want to practise.',
      'Select up to 5 best-matching stations from the PROVIDED LIST ONLY.',
      'CRITICAL ANTI-SPOILER RULE:',
      '- You may read the topic column to judge relevance, but NEVER reveal the diagnosis, condition name, or hidden secret in "reason"!',
      '- Each "reason" must be <= 14 words describing ONLY modality, clinical experience group, communication challenge, or skill focus (e.g. "Telephone · High-friction prescribing & safety-netting").',
      '- Return ONLY exact filenames from the list.',
      'Return ONLY valid JSON: {"matches":[{"file":"exact_filename.md","reason":"spoiler-free reason <= 14 words"}]}',
    ].join('\n'),
    input: [
      `TRAINEE REQUEST: ${clipText(query, 240)}`,
      '',
      'AVAILABLE NON-MOCK STATIONS (file | num | rank | modality | group | challenge | difficulty | topic):',
      lines.join('\n'),
    ].join('\n'),
  };
}

export function parseCaseFinderResponse(raw, allowedNonMockFiles) {
  const parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.matches) ? parsed.matches : []);
  const allowed = allowedNonMockFiles instanceof Set ? allowedNonMockFiles : new Set(allowedNonMockFiles || []);
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const file = String(item?.file || '').trim();
    if (!file || !allowed.has(file) || seen.has(file)) continue;
    seen.add(file);
    out.push({
      file,
      reason: clipText(item?.reason, 120) || 'Matches your requested consultation focus',
    });
    if (out.length >= 5) break;
  }
  return out;
}
