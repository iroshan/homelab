// Pure ESM engine for SCA Studio's voice-first Condition & Concept Explanation Tutor.
// Zero Node/DOM side effects — shared by server.mjs, scripts/extract-explanations.mjs, and check-explain.mjs.

import { clipText, extractLooseJson } from './ai-coach.mjs';

const DAY_MS = 24 * 3600 * 1000;

export function normalizeExplainKey(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function makeExplainId(title) {
  const slug = normalizeExplainKey(title);
  return `exp-${slug || 'topic'}`;
}

function parseExactPhrases(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const phrases = [];
  const re = /["“]([^"”]+)["”]/g;
  let m;
  let lastEnd = 0;
  while ((m = re.exec(s)) !== null) {
    const lead = s.slice(lastEnd, m.index).trim();
    const quoted = m[1].trim();
    if (quoted) {
      if (lead && /[:—–-]$/.test(lead)) {
        phrases.push(`${lead} "${quoted}"`);
      } else {
        phrases.push(quoted);
      }
    }
    lastEnd = m.index + m[0].length;
  }
  const tail = s.slice(lastEnd).trim();
  if (tail && !phrases.length) phrases.push(tail);
  return phrases.map(p => clipText(p, 360)).filter(Boolean);
}

const TAILORED_CUES = [
  { match: /heart failure/i, cue: 'Doctor, did you just say heart failure? Does that mean my heart is going to stop — am I dying?', pushback: 'So I’m not dying, then? What can we actually do about all this fluid?' },
  { match: /angina/i, cue: 'Doctor, this chest tightness when I walk uphill — am I having a heart attack?', pushback: 'Okay, so it’s not a heart attack now, but does that mean I’m going to have one soon?' },
  { match: /atrial fibrillation/i, cue: 'You mentioned atrial fibrillation on my ECG — what actually is that, doctor?', pushback: 'Is it dangerous if we just leave it alone, or do I need tablets for it?' },
  { match: /positive fit/i, cue: 'The receptionist said my stool test came back positive — does that mean I have bowel cancer?', pushback: 'One in ten still sounds scary — what else could it be, and what happens next?' },
  { match: /psa/i, cue: 'My mate had that prostate blood test — can’t I just have the PSA test to be on the safe side?', pushback: 'Wait, so even if it’s high it might not be cancer? Why would I bother then?' },
  { match: /dapagliflozin/i, cue: 'Before I start this new diabetes tablet, dapagliflozin, how does it work and what side effects should I look out for?', pushback: 'Are there any serious warning signs where I’d need to get urgent help?' },
  { match: /dnacpr/i, cue: 'Doctor, the nurse mentioned a DNACPR form — does that mean you’re giving up on treating me?', pushback: 'If I’m finding this a bit much to talk about today, do we have to decide right now?' },
  { match: /ca125/i, cue: 'You want to do a CA125 blood test for my ovaries — do you think I’ve got ovarian cancer?', pushback: 'If you think it’s probably IBS, why are we doing a cancer blood test at all?' },
  { match: /fibroids/i, cue: 'The scan says I have fibroids — are those growths cancerous?', pushback: 'So they’re definitely not cancer? Can we do anything about these heavy periods?' },
  { match: /h\.?\s*pylori/i, cue: 'Can I start the stomach tablets today and drop the stool sample off next week?', pushback: 'Why does it matter if I take the tablets before doing the stool sample?' },
  { match: /viral vs bacterial/i, cue: 'Can’t you just give me a short course of antibiotics to clear this chesty cold faster?', pushback: 'What’s the harm in taking antibiotics just in case?' },
  { match: /autosomal recessive/i, cue: 'If I’m a carrier for this condition, what are the chances our baby will actually have it?', pushback: 'So my partner needs to be tested first? What if he is a carrier too?' },
  { match: /autosomal dominant/i, cue: 'If this runs in my family as an autosomal dominant condition, what are the chances I’ve passed it on?', pushback: 'Fifty-fifty feels huge — should I even get tested?' },
  { match: /mmr/i, cue: 'I’m really nervous about the combined MMR jab — can’t my child just have single vaccines instead?', pushback: 'Why doesn’t the NHS offer single vaccines if some parents prefer them?' },
  { match: /pre-?eclampsia/i, cue: 'You said my blood pressure is high and there’s protein in my urine — what is pre-eclampsia, and is my baby okay?', pushback: 'Can I just drive myself over to the hospital after I pick up my bag?' },
  { match: /is it serious/i, cue: 'Be honest with me, doctor — is this serious?', pushback: 'So it’s something I’m stuck with forever then?' },
  { match: /long-term condition/i, cue: 'Does this mean it can’t be cured and I’ll just have to suffer with it?', pushback: 'What can we realistically do to keep my symptoms under control?' },
];

export function defaultPatientCue(card) {
  const title = String(card?.title || '').trim();
  const hay = `${title} ${card?.explanation || ''}`;
  for (const row of TAILORED_CUES) {
    if (row.match.test(hay)) return row.cue;
  }
  if (card?.kind === 'technique') {
    return `Doctor, I’m a bit unsure about this — how would you explain or handle "${title}" with me right now?`;
  }
  return `Doctor, you mentioned ${title} — could you explain what that actually means in plain English?`;
}

export function defaultPushbackCue(card) {
  const title = String(card?.title || '').trim();
  const hay = `${title} ${card?.explanation || ''}`;
  for (const row of TAILORED_CUES) {
    if (row.match.test(hay)) return row.pushback;
  }
  if (card?.managementLine) {
    return `Okay, I think I follow — is it serious, and what do I need to watch out for or do next?`;
  }
  return `Thanks doctor — is there anything I should be worried about, or anything I can do about ${title}?`;
}

export function parseExplanationMarkdown(md, source = 'curated') {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const cards = [];
  let category = 'General';
  let current = null;

  const flush = () => {
    if (!current || !current.title) return;
    const explanation = clipText(current.explanation, 900);
    if (!explanation && !current.exactPhrases.length) return;
    const card = {
      id: makeExplainId(current.title),
      category: clipText(current.category || 'General', 80),
      title: clipText(current.title, 120),
      kind: current.kind === 'technique' ? 'technique' : 'explanation',
      explanation,
      managementLine: clipText(current.managementLine, 420),
      exactPhrases: current.exactPhrases,
      patientCue: clipText(current.patientCue, 280),
      pushbackCue: clipText(current.pushbackCue, 280),
      source,
    };
    if (!card.patientCue) card.patientCue = defaultPatientCue(card);
    if (!card.pushbackCue) card.pushbackCue = defaultPushbackCue(card);
    cards.push(card);
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === '---') continue;
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      flush();
      current = null;
      category = h2[1].trim();
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      flush();
      current = {
        category,
        title: h3[1].trim(),
        kind: 'explanation',
        explanation: '',
        managementLine: '',
        exactPhrases: [],
        patientCue: '',
        pushbackCue: '',
      };
      continue;
    }
    if (!current) continue;

    const field = line.match(/^-\s*\*\*([^*]+?):?\*\*:?\s*(.+)$/);
    if (!field) continue;
    const key = field[1].trim().toLowerCase();
    const val = field[2].trim();
    if (key.startsWith('explanation')) {
      current.kind = 'explanation';
      current.explanation = val;
    } else if (key.startsWith('technique')) {
      current.kind = 'technique';
      current.explanation = val;
    } else if (key.startsWith('management') || key.startsWith('red-flag') || key.startsWith('safety')) {
      current.managementLine = val;
    } else if (key.startsWith('exact phrase')) {
      current.exactPhrases = parseExactPhrases(val);
    } else if (key.startsWith('patient cue')) {
      current.patientCue = val.replace(/^["“]|["”]$/g, '').trim();
    } else if (key.startsWith('pushback')) {
      current.pushbackCue = val.replace(/^["“]|["”]$/g, '').trim();
    }
  }
  flush();
  return cards;
}

export function mergeExplanationSources({ curated = [], generated = [], custom = [] } = {}) {
  const byId = new Map();
  const order = [];

  for (const c of curated || []) {
    if (!c?.id) continue;
    byId.set(c.id, { ...c, source: 'curated' });
    order.push(c.id);
  }

  for (const g of generated || []) {
    if (!g?.id) continue;
    const existing = byId.get(g.id);
    if (existing) {
      // Preserve curated text verbatim; only enrich missing optional metadata.
      if (!existing.managementLine && g.managementLine) existing.managementLine = g.managementLine;
      if (g.stationTags && !existing.stationTags) existing.stationTags = g.stationTags;
    } else {
      byId.set(g.id, { ...g, source: 'generated' });
      order.push(g.id);
    }
  }

  for (const u of custom || []) {
    if (!u?.id) continue;
    if (!byId.has(u.id)) order.push(u.id);
    byId.set(u.id, { ...u, source: 'custom' });
  }

  return order.map(id => byId.get(id)).filter(Boolean);
}

function normalizeDeck(existingDeck) {
  if (!existingDeck || typeof existingDeck !== 'object' || Array.isArray(existingDeck)) return {};
  const out = {};
  for (const [k, v] of Object.entries(existingDeck)) {
    if (v && typeof v === 'object') out[k] = { ...v };
  }
  return out;
}

export function mergeExplainDeck(existingDeck, cardId, outcome, meta = {}, now = Date.now()) {
  const deck = normalizeDeck(existingDeck);
  const id = String(cardId || '').trim();
  if (!id) return deck;
  const prev = deck[id] || { streak: 0, misses: 0, reviews: 0 };
  const cleanOutcome = ['solid', 'shaky', 'missed'].includes(outcome) ? outcome : 'shaky';

  let streak = prev.streak || 0;
  let misses = prev.misses || 0;
  let dueAt = now + DAY_MS;

  if (cleanOutcome === 'solid') {
    streak += 1;
    const days = streak === 1 ? 3 : streak === 2 ? 7 : 14;
    dueAt = now + days * DAY_MS;
  } else if (cleanOutcome === 'shaky') {
    streak = 0;
    dueAt = now + DAY_MS;
  } else {
    streak = 0;
    misses += 1;
    dueAt = now;
  }

  const lastJargon = Array.isArray(meta?.jargonFound)
    ? meta.jargonFound.map(j => clipText(typeof j === 'string' ? j : j?.term, 40)).filter(Boolean).slice(0, 4)
    : (prev.lastJargon || []);

  deck[id] = {
    streak,
    misses,
    reviews: (prev.reviews || 0) + 1,
    lastOutcome: cleanOutcome,
    lastVerdict: clipText(meta?.verdict || prev.lastVerdict || '', 20),
    lastDurationSec: Number.isFinite(meta?.durationSec) ? Math.max(0, Math.round(meta.durationSec)) : (prev.lastDurationSec ?? null),
    lastJargon,
    lastReviewedAt: now,
    dueAt,
  };
  return deck;
}

export function cardMasteryStatus(cardId, deck, now = Date.now()) {
  const entry = deck && typeof deck === 'object' ? deck[cardId] : null;
  if (!entry || !entry.reviews) return 'unseen';
  if ((entry.dueAt || 0) <= now) return 'due';
  if ((entry.streak || 0) >= 1) return 'solid';
  return 'shaky';
}

export function explainDeckStats(cards, deck, now = Date.now()) {
  const list = Array.isArray(cards) ? cards : [];
  let due = 0, solid = 0, shaky = 0, unseen = 0;
  for (const c of list) {
    const st = cardMasteryStatus(c.id, deck, now);
    if (st === 'due') due++;
    else if (st === 'solid') solid++;
    else if (st === 'shaky') shaky++;
    else unseen++;
  }
  return { total: list.length, due, solid, shaky, unseen };
}

export function selectExplainQueue(cards, deck, { category = 'all', filter = 'all', search = '', count = 5, now = Date.now() } = {}) {
  const q = String(search || '').trim().toLowerCase();
  const filtered = (Array.isArray(cards) ? cards : []).filter(c => {
    if (category && category !== 'all' && c.category !== category) return false;
    const st = cardMasteryStatus(c.id, deck, now);
    if (filter && filter !== 'all' && st !== filter) return false;
    if (q) {
      const hay = `${c.title} ${c.category} ${c.explanation} ${c.managementLine || ''} ${(c.exactPhrases || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const priority = c => {
    const entry = deck?.[c.id];
    const st = cardMasteryStatus(c.id, deck, now);
    if (st === 'due' && (entry?.misses || 0) > 0) return 0;
    if (st === 'due') return 1;
    if (st === 'shaky') return 2;
    if (st === 'unseen') return 3;
    return 4;
  };

  filtered.sort((a, b) => {
    const pa = priority(a), pb = priority(b);
    if (pa !== pb) return pa - pb;
    const ta = deck?.[a.id]?.lastReviewedAt || 0;
    const tb = deck?.[b.id]?.lastReviewedAt || 0;
    if (ta !== tb) return ta - tb;
    return a.title.localeCompare(b.title);
  });

  return count > 0 ? filtered.slice(0, count) : filtered;
}

export function buildExplainGradePrompt({ card, patientCue, response, round = 1, durationSec = null }) {
  const wordCount = String(response || '').trim().split(/\s+/).filter(Boolean).length;
  const paceLine = Number.isFinite(durationSec) && durationSec > 0
    ? `Spoken duration: ${Math.round(durationSec)}s (${wordCount} words)`
    : `Written/spoken length: ${wordCount} words`;

  return {
    instructions: [
      'You are a warm, sharp UK MRCGP SCA examiner grading a GP registrar’s 45-second plain-English patient explanation.',
      'Grade strictly against the curated reference explanation below — reward natural British GP phrasing (NOT word-for-word memorisation), while protecting accuracy, reassurance, and safety.',
      'Check 4 dimensions:',
      '1. Plain English & Jargon: flag any unexplained medical jargon the trainee used (e.g. arrhythmia, dysphagia, endometrial, false positive without plain numbers, BMI) with a natural plain-English swap.',
      '2. Core meaning: did they explain what it is / how it works clearly and accurately?',
      '3. Key management / reassurance / red-flag line: did they hit the crucial safety, reassurance, or next-step point?',
      '4. Delivery & chunk-and-check: empathetic, concise (ideal 25–55s), and invites patient understanding.',
      'verdict MUST be "nailed" (clear, accurate, jargon-free, hits key safety/reassurance), "closer" (good base, 1–2 tweaks needed), or "retry" (confusing, heavy jargon, or misses core safety/meaning).',
      'spokenSummary MUST be 1–2 crisp, natural spoken British English sentences suitable to read aloud to the trainee (1 win + 1 exact tweak).',
      'followUpCue: if round === 1, provide a realistic 1-sentence UK patient follow-up/pushback question for Round 2; if round >= 2, return "".',
      'Return ONLY valid JSON: {"verdict":"nailed|closer|retry","checklist":[{"item":"...","hit":true}],"jargonFound":[{"term":"...","plainSwap":"..."}],"coachNote":"2 crisp sentences","spokenSummary":"1-2 short spoken sentences","suggestedPhrase":"1-2 natural UK GP sentences","followUpCue":"1-sentence patient pushback or empty string","paceNote":"short pace comment"}',
    ].join('\n'),
    input: [
      `TOPIC: ${clipText(card?.title, 120)} (${clipText(card?.category, 60)})`,
      `PATIENT CUE (Round ${round}): ${clipText(patientCue || card?.patientCue, 280)}`,
      `REFERENCE EXPLANATION: ${clipText(card?.explanation, 700)}`,
      card?.managementLine ? `KEY MANAGEMENT / RED-FLAG LINE: ${clipText(card.managementLine, 350)}` : '',
      card?.exactPhrases?.length ? `GOLD-STANDARD EXACT PHRASES:\n${card.exactPhrases.map(p => `- ${p}`).join('\n')}` : '',
      paceLine,
      '',
      `TRAINEE RESPONSE:\n${clipText(response, 1800)}`,
    ].filter(Boolean).join('\n'),
  };
}

export function parseExplainGrade(raw, card = null) {
  let parsed = {};
  try {
    parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  } catch {
    parsed = {};
  }
  const v = String(parsed.verdict || '').trim().toLowerCase();
  const verdict = v === 'nailed' || v === 'closer' || v === 'retry' ? v : 'closer';

  const rawChecklist = Array.isArray(parsed.checklist) ? parsed.checklist : [];
  const checklist = rawChecklist
    .map(x => ({ item: clipText(x?.item, 120), hit: Boolean(x?.hit) }))
    .filter(x => x.item)
    .slice(0, 5);
  if (!checklist.length) {
    checklist.push(
      { item: 'Plain-English explanation without unexplained jargon', hit: verdict === 'nailed' },
      { item: 'Core clinical meaning explained accurately', hit: verdict !== 'retry' },
      { item: 'Key reassurance / management / red-flag line included', hit: verdict === 'nailed' }
    );
  }

  const jargonFound = (Array.isArray(parsed.jargonFound) ? parsed.jargonFound : [])
    .map(j => ({
      term: clipText(typeof j === 'string' ? j : j?.term, 48),
      plainSwap: clipText(typeof j === 'string' ? '' : j?.plainSwap, 80),
    }))
    .filter(j => j.term)
    .slice(0, 5);

  const coachNote = clipText(parsed.coachNote, 360) || 'Good effort — compare your wording against the curated phrases below.';
  const spokenSummary = clipText(parsed.spokenSummary, 240) || coachNote;
  const suggestedPhrase = clipText(parsed.suggestedPhrase, 360) || (card?.exactPhrases?.[0] || '');
  const followUpCue = clipText(parsed.followUpCue, 220);
  const paceNote = clipText(parsed.paceNote, 90);

  return {
    verdict,
    checklist,
    jargonFound,
    coachNote,
    spokenSummary,
    suggestedPhrase,
    followUpCue,
    paceNote,
  };
}

export function buildExplainTwistPrompt({ card, persona = 'anxious' }) {
  const personaMap = {
    anxious: 'anxious, worried about worst-case outcomes (e.g. cancer, heart attack, dying)',
    sceptical: 'sceptical or resistant to advice (e.g. wants antibiotics/scan or doubts the plan)',
    hurried: 'rushed on a telephone call and wants a quick, clear bottom-line answer',
    parent: 'a worried parent asking about their child',
  };
  const desc = personaMap[persona] || personaMap.anxious;
  return {
    instructions: [
      'You are writing a fresh, realistic 1–2 sentence UK GP patient opening cue and a 1-sentence Round-2 pushback cue for an MRCGP SCA explanation drill.',
      `Patient persona: ${desc}.`,
      'Sound like a real British patient on a GP phone/video call — natural, colloquial, never textbook.',
      'Return ONLY valid JSON: {"patientCue":"1-2 sentences","pushbackCue":"1 sentence"}',
    ].join('\n'),
    input: [
      `TOPIC: ${clipText(card?.title, 120)} (${clipText(card?.category, 60)})`,
      `EXPLANATION CONTEXT: ${clipText(card?.explanation, 420)}`,
      card?.managementLine ? `KEY LINE: ${clipText(card.managementLine, 240)}` : '',
    ].filter(Boolean).join('\n'),
  };
}

export function parseExplainTwist(raw, card = null) {
  let parsed = {};
  try {
    parsed = typeof raw === 'string' ? extractLooseJson(raw) : (raw || {});
  } catch {
    parsed = {};
  }
  return {
    patientCue: clipText(parsed.patientCue, 280) || card?.patientCue || defaultPatientCue(card),
    pushbackCue: clipText(parsed.pushbackCue, 240) || card?.pushbackCue || defaultPushbackCue(card),
  };
}
