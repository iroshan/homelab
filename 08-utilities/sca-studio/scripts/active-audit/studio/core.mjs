import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';

export const normal = s => String(s || '').replace(/\s+/g, ' ').trim();
export const canon = s => normal(s)
  .replace(/[’‘`]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/[‑–—]/g, '-')
  .replace(/[*_#]/g, '')
  .toLowerCase();

const INTERRUPT_NOTE = '[interrupted; any partial sentence omitted]';

const FEMALE_NAMES = new Set([
  'sharon','andrea','clara','charlotte','josephine','tracey','jane','lucy','claire','amelia','priya',
  'samantha','jennifer','elouise','margaret','joan','megan','sian','edith','candice','evelyn','georgina',
  'sarah','bethany','emily','hannah','jasmine','patricia','trish','emma','margery','aisha','mia','isla',
  'naomi','gemma','faye','freya','raya','jenny','mary','susan','helen','rachel','rebecca','laura','kate',
  'katie','chloe','sophie','olivia','jessica','amy','anna','alice','nicola','karen','julie','lisa','linda',
  'caroline','catherine','elizabeth','victoria','louise','fiona','joanne','michelle','natalie','paula',
  'wendy','diane','angela','deborah','sandra','sally','anne','maria','sophia','grace','zoe','maya','leila'
]);
const MALE_NAMES = new Set([
  'ben','benjamin','roger','james','peter','josh','joshua','mark','gareth','flavio','david','john','michael','gerald',
  'stanley','eric','adewale','jason','mike','nathaniel','daniel','simon','jeffrey','ethan','joseph','fabio',
  'paul','andrew','richard','thomas','tom','william','robert','george','harry','jack','oliver','charlie',
  'henry','edward','charles','arthur','frederick','samuel','sam','matthew','matt','luke','adam','alex',
  'christopher','chris','stephen','steven','kevin','brian','graham','alan','martin','colin','keith','ian',
  'stuart','neil','craig','scott','liam','noah','ryan','callum','owen','mohammed','ali','tariq','raj','arjun'
]);

/** A skipped question leaves the transcript but its identifier stays reserved. */
export function lastVoiceTurnId(station) {
  let max = station.turnHighWater || 0;
  for (const rows of [station.turns, station.voiceEvents, station.turnTimings]) {
    for (const row of rows || []) {
      if (Number.isSafeInteger(row.turnId)) max = Math.max(max, row.turnId);
    }
  }
  return max;
}

export function callerInfo(brief, actor, number) {
  const rawSummary = normal(actor.split(/^### Opening (?:Sentence|Statement)/im)[0]);
  const summary = rawSummary.toLowerCase();
  const openingHead = (actor.match(/^### Opening (?:Sentence|Statement)[^\n]*/im)?.[0] || '').toLowerCase();
  const briefName = brief.match(/^\*{0,2}Name:\*{0,2}[ \t]*([^\n]{2,60})$/im)?.[1]?.trim() || '';
  const briefAge = Number(brief.match(/^\*{0,2}Age:\*{0,2}[ \t]*(\d+)/im)?.[1] || 0);
  const briefGender = (brief.match(/^\*{0,2}(?:Gender|Sex):\*{0,2}[ \t]*(female|male)\b/im)?.[1] || actor.match(/^\*{0,2}(?:Gender|Sex):\*{0,2}[ \t]*(female|male)\b/im)?.[1] || '').toLowerCase();
  const callerClause = (summary + ' ' + openingHead).split(/\b(?:about your|calling (?:the gp )?(?:about|regarding|to discuss)|discussing your|regarding your|as the carer for|as [a-z’']+s (?:mother|mum|father|dad)|without [a-z]+ present)\b/i)[0];
  const mName = rawSummary.match(/\b(?:father|mother|mum|dad|carer|nurse):\s*([A-Z][a-z]+(?: [A-Z][a-z]+)?)/i)
    || rawSummary.match(/\byou are (?:(?:mr|mrs|ms|miss|dr)\.?\s+)?([A-Z][a-z]+(?: [A-Z][a-z]+)?)(?!['’]s\b)/i)
    || rawSummary.match(/\bnamed ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/i);
  const fieldName = text => text.match(/^\*{0,2}(?:Name|Actor|Speaking with):\*{0,2}[ \t]*([^,\n(]{2,60})/im)?.[1]?.trim();
  const speaker = brief.match(/^\*{0,2}Speaking with:\*{0,2}[ \t]*([^\n]+)/im)?.[1] || '';
  const actorHead = actor.split(/^### Opening/im)[0];
  const actorName = fieldName(actorHead);
  const speakerName=fieldName('Speaking with: '+speaker);
  // A hyphen is part of the speaker's name (e.g. Al-Hassan), not a field separator.
  const matchedName=mName?.[1]?.trim();
  const suffix=mName && rawSummary.slice(mName.index+mName[0].length).match(/^(?:[-‑][\p{L}]+)+/u)?.[0];
  const candidate = actorName || (matchedName && matchedName+(suffix||'')) || speakerName || '';
  const callerName = (candidate && /^[A-Z]/.test(candidate) && !/^(?:A|An|The|Hard|Alone|Speaking|Calling|Feeling|Worried|Anxious|Mr|Mrs|Ms|Miss|Dr|This|In|On)\b/.test(candidate))
    ? candidate
    : briefName;
  const callerAge = Number(callerClause.match(/\b(\d{2})\s*(?:-|\u2011)?\s*year(?:-|\u2011)?old\b|\baged\s+(\d{2})\b|,\s*(\d{2}),/)?.slice(1).find(Boolean) || briefAge || 40);
  const first = (callerName.split(/\s+/)[0] || '').replace(/[^a-z]/gi, '').toLowerCase();
  const explicitFemale = /\b(?:woman|lady|mother|mum|female|wife|girl|mrs|ms|miss)\b/.test(callerClause)
    || /\bas [a-z’']+s (?:mother|mum)\b/.test(summary)
    || /\((?:mum|mother|wife|daughter)\b/.test(openingHead);
  const explicitMale = /\b(?:man|gentleman|father|dad|male|husband|boy|mr)\b/.test(callerClause)
    || /\bas [a-z’']+s (?:father|dad)\b|\bas the father of\b/.test(summary)
    || /\((?:dad|father|husband|son)\b/.test(openingHead);
  // The record can describe a child or relative. Prefer the actor's own fields and
  // relationship, and ignore references to the patient's gender later in the story.
  const actorGender = actorHead.match(/^\*{0,2}(?:Caller gender|Gender|Sex):\*{0,2}[ \t]*(female|male)\b/im)?.[1]?.toLowerCase();
  const role = summary.match(/\byou are (?:mrs?\.? |ms |miss |dr )?[\p{L}’'-]+(?: [\p{L}’'-]+){0,2},\s*(?:(?:aged )?\d{1,2},\s*)?(?:the |a |an |his |her )?(?:\d{1,2}[-‑ ]year[-‑ ]old )?(mother|mum|wife|sister|daughter|female|woman|father|dad|husband|brother|son|male|man)\b/u)?.[1]
    || speaker.toLowerCase().match(/^(?:mother|mum|father|dad)\b/)?.[0]
    || speaker.toLowerCase().split('(')[0].match(/^[^,]+,(?:\s*\d+,)?\s*(?:his|her|their|the|patient's|patient’s) (mother|mum|wife|sister|daughter|father|dad|husband|brother|son)\b/)?.[1];
  const speakerIsSelf = /^patient$/i.test(String(speakerName||'').trim()) || /^\(?patient\)?$/i.test(String(speaker||'').trim()) || /\(patient\)/i.test(speaker);
  const proxy = Boolean((!speakerIsSelf && speaker && speakerName!==briefName) || callerName && briefName && callerName.toLowerCase()!==briefName.toLowerCase() &&
    /\b(?:about your|on behalf of|as the carer|only voice|speaking alone|registrar|proxy|calling about|your (?:son|daughter|husband|wife))\b/i.test(summary));
  const ageGender = brief.match(/^\*{0,2}Age:\*{0,2}[^\n]{0,45}?\b(male|female)\b/im)?.[1]?.toLowerCase();
  let gender = actorGender?.[0] || (role ? (/^(?:mother|mum|wife|sister|daughter|female|woman)$/.test(role)?'f':'m') : null);
  if (!gender && proxy && (FEMALE_NAMES.has(first)||MALE_NAMES.has(first))) gender=FEMALE_NAMES.has(first)?'f':'m';
  if (!gender && !proxy && briefName && callerName===briefName && (speakerName===briefName || !explicitMale&&!explicitFemale)) gender=briefGender[0]||ageGender?.[0];
  if (!gender) gender=explicitFemale && !explicitMale ? 'f' : explicitMale && !explicitFemale ? 'm' : null;
  if (!gender) {
    if (proxy) {
      // A proxy caller can have a different gender from the patient. Never
      // inherit the patient's brief gender or symptoms for the speaker; use
      // only the speaker's own relationship/name cues and otherwise expose
      // an unknown gender for human review.
      const speakerFemale = /\b(?:mother|mum|mummy|wife|sister|daughter|woman|female|lady|girl|mrs|ms|miss)\b/i.test(speaker);
      const speakerMale = /\b(?:father|dad|daddy|husband|brother|son|man|male|gentleman|boy|mr)\b/i.test(speaker);
      if (speakerFemale && !speakerMale) gender = 'f';
      else if (speakerMale && !speakerFemale) gender = 'm';
    } else {
      if (briefGender === 'female') gender = 'f';
      else if (briefGender === 'male') gender = 'm';
      else if (FEMALE_NAMES.has(first)) gender = 'f';
      else if (MALE_NAMES.has(first)) gender = 'm';
      else if (/\b(?:pregnant|pregnancy|period|periods|endometrium|ovarian|breast|vulv|vaginal|menopause)\b/.test(summary + ' ' + brief.toLowerCase())) gender = 'f';
      else if (/\b(?:prostate|testosterone|erectile|testicle|penis)\b/.test(summary + ' ' + brief.toLowerCase())) gender = 'm';
      else gender = 'f';
    }
  }
  const voice = gender === 'm'
    ? (callerAge >= 50 || number % 2 === 0 ? 'bm_george' : 'bm_daniel')
    : (callerAge >= 50 || number % 2 === 1 ? 'bf_alice' : 'bf_emma');
  return { voice, callerName, patientName: briefName, gender, isProxy: proxy };
}

function extractMarkdownImages(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    const rawPath = m[2].trim();
    const base = path.basename(rawPath);
    if (!base || !/^[a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif)$/i.test(base) || seen.has(base)) continue;
    seen.add(base);
    out.push({ alt: (m[1] || 'Clinical image').trim(), file: base });
  }
  return out;
}

export function parseCaseMarkdown(source, file, number, custom = false) {
  const normalized = String(source || '').replace(/\r/g, '');
  const parts = normalized.split(/^## [1-5]\.\s+[^\n]+\n/gm);
  if (!parts[1]?.trim() || !parts[2]?.trim() || !parts[3]?.trim()) throw Error('Missing station material in ' + file);
  const clean = s => s.replace(/\n---\s*$/, '').trim();
  const [brief, actor, rubric] = parts.slice(1, 4).map(clean);
  const references = clean(parts[5] || '');
  const header = parts[0] || '';
  const isScaPrep = /scaprep/i.test(header);
  const isNative = /native\s+medical/i.test(header);
  const sourcePlatform = custom ? 'custom' : isScaPrep ? 'scaprep' : isNative ? 'native' : 'scarevision';
  const missingActor = /role player instructions are missing/i.test(actor);
  const summary = normal(actor.split(/^### Opening/im)[0]).toLowerCase();
  const headerConsult = (header.match(/>\s*\*\*Consultation:\*\*\s*([^\n]+)/i)?.[1] || '').toLowerCase();
  const modText = (isScaPrep || isNative)
    ? (headerConsult + ' ' + summary + ' ' + normal(brief).toLowerCase() + ' ' + normal(actor.slice(0, 1200)).toLowerCase())
    : summary;
  const isVideo = /\bvideo\b/.test(headerConsult) || /\b(?:video\s+(?:consult\w*|appointment|call|follow[\s-]up|link)|(?:on|over|via|by)\s+(?:a\s+)?video|requested\s+a\s+video)\b/.test(modText);
  const isF2F = !/\b(?:telephone|phone|video)\b/.test(headerConsult) && (/\bface[\s-]to[\s-]face\b/.test(headerConsult) || /\bface[\s-]to[\s-]face\s+(?:consultation|appointment|call)\b/.test(summary));
  const isVideoOrF2F = isVideo || isF2F;
  let hasRubric = false, schedule = null;
  try { schedule = markingSchedule({ file, rubric }); hasRubric = true; } catch {}
  const explicitTel = /\b(?:telephone|phone)\b/.test(headerConsult) || /\b(?:telephone|phone)\s+(?:consultation|appointment|call)\b|\b(?:over|on)\s+the\s+phone\b/.test(modText);
  const telephone = !missingActor && !isVideoOrF2F && (explicitTel || ((isScaPrep || isNative) && hasRubric));
  const video = !missingActor && !telephone && !isF2F && hasRubric && (isVideo || (!isScaPrep && !isNative));
  const modality = telephone ? 'telephone' : video ? 'video' : 'other';
  const playable = telephone || video;
  const title = file.replace(/_/g, ' ').replace(/\.md$/, '');
  const { voice, callerName, patientName, gender, isProxy } = callerInfo(brief, actor, number);
  const briefImages = extractMarkdownImages(brief);
  const refImages = extractMarkdownImages(references);
  const hasImages = briefImages.length + refImages.length > 0;
  return { file, number, title, brief, actor, rubric, references, sourcePlatform, briefImages, refImages, hasImages, telephone, video, modality, playable, voice, callerName, patientName, gender, isProxy, custom, schedule };
}

export function sanitizeCaseFilename(topic, patientName) {
  const slug = (s, max = 60) => String(s || '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max);
  const p = slug(patientName, 40);
  const t = slug(topic, p ? 60 : 90) || 'Custom_Case';
  const base = p && !t.toLowerCase().includes(p.toLowerCase()) ? `${t}_${p}` : t;
  return base.slice(0, 90) + '.md';
}

export function buildCaseMarkdown(data) {
  const str = (v, fb = '') => (typeof v === 'string' && v.trim() ? v.trim() : fb);
  const list = v => Array.isArray(v) ? v.map(x => String(x || '').trim()).filter(Boolean) : [];
  const title = str(data.title, 'Custom SCA Case');
  const patientName = str(data.patientName, 'Patient');
  const age = str(String(data.age ?? ''), '40');
  const genderRaw = str(data.gender, '').toLowerCase();
  const genderWord = /^m/.test(genderRaw) ? 'male' : /^f/.test(genderRaw) ? 'female' : '';
  const modRaw = str(data.modality, 'telephone').toLowerCase();
  const modality = modRaw === 'video' ? 'video' : 'telephone';
  const pmh = list(data.pmh);
  const meds = list(data.medications);
  const notes = str(data.medicalNotes, 'Booked for a consultation with the GP.');
  const rawRole = str(data.roleSummary, '');
  const modSentence = `This is a ${modality} consultation.`;
  const hasMod = /\b(?:telephone|phone|video)\s+(?:consultation|appointment|call)\b/i.test(rawRole);
  const hasGender = genderWord && new RegExp(`\\b(?:${genderWord}|man|woman|male|female|mother|father|mum|dad)\\b`, 'i').test(rawRole);
  const roleLead = hasMod
    ? rawRole
    : `${modSentence} ${rawRole || `You are ${patientName}, a ${age}-year-old${genderWord ? ' ' + genderWord : ''} patient.`}`.trim();
  const roleSummary = (!hasGender && genderWord)
    ? `${roleLead} (${age}-year-old ${genderWord}.)`
    : roleLead;
  const openingRaw = str(data.openingSentence, 'Hello doctor, thanks for seeing me.');
  const opening = /^[“"]/.test(openingRaw) ? openingRaw : `“${openingRaw.replace(/^["“”]+|["“”]+$/g, '')}”`;
  const openHistory = str(data.openHistory, 'Share your main symptoms naturally when asked.');
  const historyIfAsked = str(data.historyIfAsked, '');
  const ideas = str(data.ideas, 'You are unsure what is causing this and want a clear explanation.');
  const concerns = str(data.concerns, 'You are worried things will keep getting worse if nothing changes.');
  const expectations = str(data.expectations, 'You want a practical plan and reassurance.');
  const howToReact = str(data.howToReact, 'Respond naturally in concise British English; warm up if the doctor listens and explains clearly.');
  const d1 = list(data.domain1);
  const d2 = list(data.domain2);
  const d3 = list(data.domain3);
  const pitfalls = list(data.pitfalls);
  const learningPoints = list(data.learningPoints);
  if (!d1.length || !d2.length || !d3.length) {
    throw Error('Marking schedule needs at least one criterion in each of the 3 domains.');
  }
  const fmtCrit = items => items.map(t => `> **[POSITIVE CRITERION]** ✓ ${t}`).join('\n\n');
  const lines = [
    `# MRCGP SCA Case: ${title}`,
    '',
    `> **Patient:** ${patientName}, age ${age}`,
    `> **Source Platform:** Custom Ingested Case`,
    `> **Status:** Complete`,
    '',
    '---',
    '',
    '## 1. Candidate Instructions & Patient Medical Record',
    '',
    `**Name:** ${patientName}`,
    `**Age:** ${age}`,
    '',
    '### Past Medical History',
    '',
    ...(pmh.length ? pmh : ['Nil significant']),
    '',
    '### Medication History',
    '',
    ...(meds.length ? meds : ['Nil regular', 'NKDA']),
    '',
    '### Medical Notes & Reason for Consultation',
    '',
    notes,
    '',
    '---',
    '',
    '## 2. Role Player / Actor Instructions',
    '',
    '### Role Summary',
    '',
    roleSummary,
    '',
    '### Opening Sentence',
    '',
    opening,
    '',
    '### Open History',
    '',
    openHistory,
    ...(historyIfAsked ? ['', 'History if asked', historyIfAsked] : []),
    '',
    'Ideas',
    ideas,
    '',
    'Concerns',
    concerns,
    '',
    'Expectations',
    expectations,
    '',
    'How to React:',
    howToReact,
    '',
    '---',
    '',
    '## 3. Examiner Marking Schedule',
    '',
    '### Domain 1: Data Gathering & Diagnosis',
    '',
    fmtCrit(d1),
    '',
    '### Domain 2: Clinical Management & Medical Complexity',
    '',
    fmtCrit(d2),
    '',
    '### Domain 3: Relating to Others',
    '',
    fmtCrit(d3),
    ...(pitfalls.length ? ['', '### Negative Pitfalls & Safety Alerts', '', ...pitfalls.flatMap(p => [`> **[NEGATIVE PITFALL]** ✗ ${p}`, ''])] : []),
    ...(learningPoints.length ? ['', '---', '', '## 4. Key Learning Points & Guidelines', '', ...learningPoints.map(p => `- ${p}`)] : []),
    '',
  ];
  return {
    filename: sanitizeCaseFilename(title, patientName),
    markdown: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n',
  };
}

export function loadBank(dir, customDir = null,review=null) {
  const entries = [];
  if (dir && fs.existsSync(dir)) {
    for (const file of fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort()) {
      entries.push({ dir, file, custom: false });
    }
  }
  if (customDir && fs.existsSync(customDir)) {
    const existing = new Set(entries.map(e => e.file.toLowerCase()));
    for (const file of fs.readdirSync(customDir).filter(n => n.endsWith('.md')).sort()) {
      if (!existing.has(file.toLowerCase())) entries.push({ dir: customDir, file, custom: true });
    }
  }
  return entries.map(({ dir: folder, file, custom }, index) => {
    const source = fs.readFileSync(path.join(folder, file), 'utf8');
    const revised=review&&!custom?review(source,file):source;
    const entry=parseCaseMarkdown(revised,file,index+1,custom);
    if(revised!==source)entry.clinicalUpdate=true;
    return entry;
  });
}

export function newStation(bank, history, replay, excludeFile = null, options = {}) {
  const mode = options?.mode || 'telephone';
  const pickFile = options?.pickFile || null;
  if (pickFile) {
    const picked = bank.find(c => c.file === pickFile && c.playable);
    if (!picked) throw Error('Selected station is unavailable.');
    return { id: randomUUID(), file: picked.file, number: picked.number, modality: picked.modality, created: Date.now(), stage: 'brief', deadline: 0, turns: [], latencies: [], turnTimings: [], report: null, pending: null };
  }
  const used = new Set(history.map(h => h.file));
  const mockSet = options?.excludeMockFiles instanceof Set ? options.excludeMockFiles : new Set(options?.excludeMockFiles || []);
  const rawPool = mode === 'remote' ? bank.filter(c => c.playable) : bank.filter(c => c.telephone);
  const nonMockPool = !replay && mockSet.size ? rawPool.filter(c => !mockSet.has(c.file)) : rawPool;
  if (!replay && !nonMockPool.length && rawPool.length) throw Error('Only reserved mock stations are available. Change the station pool or open Timed mock.');
  const pool = nonMockPool;
  const unseen = pool.filter(c => !used.has(c.file));
  const baseChoices = unseen.length ? unseen : pool;
  const filtered = excludeFile && baseChoices.length > 1 ? baseChoices.filter(c => c.file !== excludeFile) : baseChoices;
  const choices = filtered.length ? filtered : baseChoices;
  if (!choices.length) throw Error('No stations found.');
  const c = replay ? bank.find(c => c.file === replay && (c.playable || c.telephone)) : choices[randomInt(choices.length)];
  if (!c) throw Error('The original case is unavailable.');
  return { id: randomUUID(), file: c.file, number: c.number, modality: c.modality || (c.telephone ? 'telephone' : 'video'), created: Date.now(), stage: 'brief', deadline: 0, turns: [], latencies: [], turnTimings: [], report: null, pending: null };
}

export const patientRules = `You are the caller in a fictional UK remote (telephone or video) GP consultation. Play only the person speaking, including when someone calls about a relative or resident. Use LOCKED ACTOR for what you know, what you believe and what would change your mind. LOCKED RECORD supplies background. An actor's belief or request may be mistaken. A condition in the actor's instructions becomes relevant only when it actually happens in the conversation.`;

function openingSections(c) {
  const roleSummary = c.actor.split(/^### Opening (?:Sentence|Statement)[^\n]*\n/im)[0]?.trim() || '';
  const opening = c.actor.split(/^### Opening (?:Sentence|Statement)[^\n]*\n/im)[1]?.split(/^### /m)[0]?.trim() || '';
  const identityLines = c.brief.split('\n').filter(l => /^\*{0,2}(?:Name|Age|DOB|Date of Birth|Sex|Gender):/i.test(l.trim())).join('\n');
  return { roleSummary, opening, identityLines };
}

function isPureOpeningOrIdCheck(text, c) {
  let q = canon(text).replace(/[.,?!]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q || q.length > 260) return false;
  if (!/\b(?:how (?:can|may) i help|what brings you|what can i do for you|what would you like to (?:talk|discuss)|what'?s brought you|tell me what'?s been happening)\b/.test(q)) return false;
  q = q.replace(/\b(?:dr|doctor)\s+[a-z'-]+\b/g, ' ');
  for (const full of [c?.patientName, c?.callerName]) {
    for (const part of canon(full).split(/[^a-z]+/).filter(w => w.length >= 2)) {
      q = q.replace(new RegExp('\\b' + part + '\\b', 'g'), ' ');
    }
  }
  const remainder = q
    .replace(/\b(?:hello|hi|good morning|good afternoon|good evening|thanks?|thank you|calling|from|surgery|practice|clinic|telephone|phone|call|line|this is|my name is|i am|i'm|dr|doctor|gp)\b/g, ' ')
    .replace(/\b(?:could|can|may|might|would|just|first|before|start|please|quickly|briefly|speaking)\b/g, ' ')
    .replace(/\b(?:confirm|check|verify|tell|give|am|who|full|name|date|birth|dob|age|address|postcode|patient|caller)\b/g, ' ')
    .replace(/\b(?:somewhere|private|alone|safe|talk|hear|okay|ok|good|time)\b/g, ' ')
    .replace(/\b(?:how|help|what|brings|bring|brought|here|do|like|discuss|happening|been)\b/g, ' ')
    .replace(/\b(?:today|now|and|also|so|um|uh|right|well|to|for|you|your|me|my|i|we|with|the|a|an|of|in|on|at|is|are|it|that|this|if|there)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return !remainder;
}

export function turnMaterial(c, s) {
  const doc = s.turns.at(-1)?.text || '';
  if (s.turns.length === 1 && isPureOpeningOrIdCheck(doc, c)) {
    const { roleSummary, opening, identityLines } = openingSections(c);
    if (opening) return { ...c, brief: identityLines, actor: `${roleSummary}\n### Opening Sentence\n${opening}`.trim() };
  }
  // The actor describes what the caller already knows of previous consultations or results.
  // Keep clinician-only impressions, withheld notes and results out of both generation and evidence.
  const brief = c.brief.split(/^### Medical Notes & Reason for Consultation\s*$/im)[0].trimEnd();
  return { ...c, brief };
}

export function performerBrief(actor) {
  // Preserve every source passage, including conditions embedded in the history. Older or
  // restricted openings without a complete set of headings can be performed as written.
  const historyStart = actor.search(/^### Open History\s*$/im);
  const perspectiveStart = actor.search(/^Ideas\s*$/im);
  if (historyStart < 0 || perspectiveStart <= historyStart) return actor;
  const perspective = actor.slice(perspectiveStart);
  if (!/^Concerns\s*$/im.test(perspective) || !/^Expectations\s*$/im.test(perspective) || !/^How to React:?\s*$/im.test(perspective)) return actor;
  return [
    actor.slice(0, historyStart).trimEnd(),
    "CALLER'S POINT OF VIEW AND CONDITIONS FOR A CHANGE OF MIND",
    perspective.trim(),
    'HISTORY TO DRAW ON AS THE CONVERSATION ALLOWS',
    actor.slice(historyStart, perspectiveStart).trim(),
  ].join('\n\n');
}

export function cleanHistoryTurn(t) {
  const spoken = typeof t.spoken === 'string'
    ? t.spoken
    : normal(String(t.text || '').replace(/\s*\[interrupted;[^\]]*\]/gi, ''));
  return spoken;
}

// Preserve original evidence, including names, timings and speaker indices.
export function assessmentText(t) {
  let text=String(formatTurnText(t)??'').replace(/\{\s*\}/g,' ');
  if(t.role==='patient')text=text.replace(/\[(?:(?:mild|deep|long|soft|heavy)\s+)?sighs?(?: of tiredness)?\]/gi,' ');
  return text.replace(/\s+/g,' ').trim() || '[unclear audio]';
}

export function formatTurnText(t) {
  if (t.role !== 'patient') return t.text;
  if (typeof t.spoken === 'string') {
    return (t.spoken + (t.interrupted ? ' ' + INTERRUPT_NOTE : '')).trim();
  }
  return t.text;
}

// Static, server-cache-friendly prompt for fluid plain-text patient dialogue (no JSON/quote blocking).
// Always withholds clinician-only "Medical Notes & Reason for Consultation" so hidden findings stay private.
export function fluidPatientInput(c, s, protocol) {
  const input = [];
  for (const t of s.turns) {
    if (t.role === 'doctor') {
      input.push({ role: 'user', content: t.text });
    } else {
      const spoken = cleanHistoryTurn(t);
      if (spoken) input.push({ role: 'assistant', content: spoken });
    }
  }
  const safeBrief = c.brief.split(/^### Medical Notes & Reason for Consultation\s*$/im)[0].trimEnd();
  const modeNote = c.modality === 'video'
    ? 'MODALITY: Video consultation. If the GP asks to look at a rash, swelling or observation described in the actor brief, describe what is visible naturally.'
    : 'MODALITY: Telephone consultation.';
  return {
    instructions: [
      patientRules,
      modeNote,
      protocol,
      'LOCKED RECORD\n' + safeBrief,
      'LOCKED ACTOR\n' + performerBrief(c.actor),
      'Respond ONLY with the exact words the caller speaks aloud in natural, unscripted British English. No JSON, no quotation marks around the whole reply, no stage directions, no speaker labels, no markdown formatting, and no internal reasoning.'
    ].join('\n'),
    input,
  };
}

export function cleanPatientReply(raw, c, onShadow) {
  let text = String(raw || '').trim();
  // Gracefully unwrap JSON {"reply": "..."} if returned by a model or test fixture.
  if (text.startsWith('{') || /^```(?:json)?\s*\{/i.test(text)) {
    try {
      const obj = decode(text);
      if (typeof obj?.reply === 'string') text = obj.reply;
    } catch {}
  }
  let reply = normal(text);
  if ((reply.startsWith('"') && reply.endsWith('"')) || (reply.startsWith('“') && reply.endsWith('”'))) {
    reply = reply.slice(1, -1).trim();
  }
  const invalidStyle = !reply || reply.length > 1200 ||
      /(?:as an ai|examiner marking|from an examiner(?:'|’)s perspective|mrcgp sca|candidate performance|candidate should|role player instructions|^\s*(?:doctor|examiner|patient):|^(?:you(?:'|’)re absolutely right|that(?:'|’)s an excellent question|great question[!.]|certainly[,!]|thank you for asking|i appreciate your concern))/i.test(reply);
  if (invalidStyle) throw evidenceError('reply-format', null);
  // Non-blocking factual diagnostics logged for debrief/audit without stalling the consultation.
  if (c && onShadow) {
    const safeBrief = String(c.brief || '').split(/^### Medical Notes & Reason for Consultation\s*$/im)[0];
    const checkSource = [safeBrief, c.actor].filter(Boolean);
    const hard = contradictsExcerpts(reply, checkSource);
    if (hard) onShadow(hard);
    else {
      const soft = shadowContradiction(reply, safeBrief);
      if (soft) onShadow(soft);
    }
  }
  return reply;
}

export function patientInput(c, s, protocol) {
  const input = [];
  for (const t of s.turns) {
    if (t.role === 'doctor') {
      input.push({ role: 'user', content: t.text });
    } else {
      const spoken = cleanHistoryTurn(t);
      if (spoken) input.push({ role: 'assistant', content: spoken });
    }
  }
  const outstanding = unresolvedDecision(c, "I'm happy with that.", s.turns.at(-1)?.text || '', s.turns);
  if (outstanding) protocol += '\nAt this decision, the conversation has left this point open: ' + outstanding + ' Respond in your own words. Use the locked actor to support your reply.';
  return {
    instructions: patientRules + '\n' + protocol + '\nLOCKED RECORD\n' + c.brief + '\nLOCKED ACTOR\n' + performerBrief(c.actor) + '\nReturn only JSON with reply (words to speak) and evidence, plus an optional routine field when evidence is null for a purely fact-free low-risk act (one of: greeting, farewell, consent_questions, ack_explanation, ask_transport, ask_waiting_time, ask_next_steps, ask_clarification, uncertain_recall). Copy one short, continuous phrase from the actor or record for each factual point, symptom, concern, medication, reservation, or decision, using a string for one or an array of up to three separate strings. Keep the original spelling and numbers; never state a numeric medication dose unless supported in that medicine’s own excerpt. Do not join excerpts with ellipses or cite section labels. Never use routine if your reply includes a reservation, concern, symptom, refusal, or condition—use case evidence instead. After ordinary safety-netting, favour a brief reaction, practical logistics question, or unresolved concern; if the doctor asks you to talk through or repeat back the plan, preserve who acts, the action, the trigger, the timing, and any negation accurately, or ask a focused clarification if uncertain. For “What do you mean by …?” you may quote the exact phrase the doctor just used as evidence.',
    input,
  };
}

export function patientRetryInput(prompt, reason) {
  const guidance = {
    'evidence-not-in-case': 'The last citation was not found in case text. Answer with one relevant point and copy one continuous supporting phrase word for word, including its digits. Do not quote the doctor as evidence of a case fact or join separate phrases.',
    'evidence-too-short': 'The last citation did not identify a case fact. Copy one exact, meaningful phrase supporting the answer. For a simple fact-free reaction or lack of recall use null.',
    'plan-readback': 'The spoken reply did not accurately explain the plan. Repeat the doctor’s actual actions, triggers and timing, or ask for clarification. A case quotation cannot establish what the doctor said.',
    'null-evidence-rejected': 'The previous reply used null evidence without passing the routine/plan check. If answering a clinical/symptom question or raising a reservation, concern, or condition, cite an exact continuous supporting phrase from the actor or record. If giving a pure fact-free reaction, logistics question, or teach-back, keep who acts, the trigger, polarity, and timing exact or ask a focused clarification.',
    'medication-dose': 'The stated dose was not supported by that medicine’s own excerpt. Cite the exact excerpt containing that medicine and its compatible dose, or say you are not sure of the exact dose.',
    'evidence-format': 'Return evidence as one short, continuous quoted string copied from the case. Use null only for a fact-free reply.',
  }[reason] ?? 'Check the case facts and return the reply and its supporting evidence as valid JSON.';
  return { ...prompt, instructions: prompt.instructions + '\nThe previous draft failed the case check. ' + guidance };
}

export function directOpening(c, s) {
  const afterGreet = s.turns.length === 2 && s.turns[0]?.role === 'patient' && s.turns[1]?.role === 'doctor';
  if (s.turns.length !== 1 && !afterGreet) return null;
  const docTurn = afterGreet ? s.turns[1] : s.turns[0];
  if (docTurn?.role !== 'doctor') return null;
  const question = canon(docTurn.text).replace(/[.,?!]/g, '').trim();
  if (!/^(?:(?:hello|hi|good morning|good afternoon) )?(?:what brings you (?:in|here)|how (?:can|may) i help(?: you)?|what can i do for you|can you tell me what's been happening)(?: today)?$/.test(question)) return null;
  const line = normal(c.actor.split(/^### Opening (?:Sentence|Statement)[^\n]*\n/im)[1]?.split(/^### /m)[0] || '').replace(/^[“"]|[”"]$/g, '');
  if (!line || line.length > 600 || /[\[\]#*]/.test(line) || /^(?:you\b|the patient\b|start by\b|begin by\b|tell the\b|say\b)/i.test(line) || !/^(?:i\b|i['’]|we\b|we['’]|it\b|it['’]|the\b|this\b|that\b|they\b|they['’]|can\b|could\b|look\b|hello\b|hi\b|good (?:morning|afternoon|evening)\b|sorry\b|dear\b|a quick\b|thanks?\b|thank you\b|doctor\b|my\b|please\b|yeah\b|yes\b|well\b|oh\b)/i.test(line)) return null;
  return line;
}

export function decode(raw) {
  const trimmed = String(raw || '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  try { return JSON.parse(trimmed); } catch {
    const start = trimmed.indexOf('{'), end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw Error('The response was not valid JSON.');
  }
}

const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fortnight: 14, fifteen: 15, twenty: 20, thirty: 30, half: 0.5 };
const UNIT_DAYS = { minute: 1 / 1440, min: 1 / 1440, hour: 1 / 24, hr: 1 / 24, day: 1, week: 7, wk: 7, month: 30, mth: 30, year: 365, yr: 365 };
const EVIDENCE_STOP = new Set(['you','are','this','is','a','an','the','in','on','of','to','for','and','or','with','at','by','it','as','be','that','who','your','my','i','we','telephone','phone','consultation','call','role','summary']);
const BODY_SITES = ['heel','foot','ankle','knee','hip','leg','calf','thigh','arm','shoulder','elbow','wrist','hand','finger','ear','eye','breast','side','chest','loin','flank','groin','jaw','cheek','temple','lung','kidney'];

// Extract ONLY explicit onset/duration constructions (not frequency like "twice a day" or episode length "an hour every morning").
function extractOnsetDurations(text) {
  const c = canon(text)
    .replace(/\b(?:once|twice|three times|four times|\d+\s*times)\s+(?:a|per|each|every)\s+(?:day|week|month|hour)\b/g, ' ')
    .replace(/\b(?:every|each|per)\s+(?:morning|evening|night|day|week|month|hour)\b/g, ' ')
    .replace(/\b(?:for\s+(?:about\s+)?(?:a|an|\d+|one|two|three|four|five|half\s+an?)\s+(?:minutes?|mins?|hours?|hrs?))\s+(?:every|each|at\s+a\s+time|in\s+the\s+morning)\b/g, ' ');
  const ranges = [];
  const durToken = '(\\d+(?:\\.\\d+)?|a|an|one|two|couple(?:\\s+of)?|three|four|five|six|seven|eight|nine|ten|eleven|twelve|few|several|half(?:\\s+a)?)\\s*(?:(?:to|or|-)\\s*(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\\s*)?(days?|weeks?|wks?|months?|mths?|years?|yrs?)';
  const onsetRe = new RegExp(`(?:\\b(?:for|past|last|over|since|about|around)\\s+(?:the\\s+(?:past|last)\\s+)?${durToken}\\b|\\b${durToken}\\s+ago\\b)`, 'g');
  for (const m of c.matchAll(onsetRe)) {
    const raw1 = (m[1] || m[4] || '').replace(/\s+(?:of|a)$/, '');
    const raw2 = m[2] || m[5] || '';
    const unit = (m[3] || m[6] || '').replace(/s$/, '');
    const mult = UNIT_DAYS[unit];
    if (!mult || !raw1) continue;
    let lo, hi;
    if (raw1 === 'few' || raw1 === 'several') { lo = 2 * mult; hi = 6 * mult; }
    else {
      const n1 = Number.isFinite(Number(raw1)) ? Number(raw1) : (NUM_WORDS[raw1] ?? 1);
      const n2 = raw2 ? (Number.isFinite(Number(raw2)) ? Number(raw2) : (NUM_WORDS[raw2] ?? n1)) : n1;
      lo = Math.min(n1, n2) * mult; hi = Math.max(n1, n2) * mult;
    }
    ranges.push([lo, hi]);
  }
  if (/\b(?:started|began|came on|appeared|developed)\s+(?:just\s+)?(?:today|this morning|this afternoon|tonight|just now)\b/.test(c)) ranges.push([0, 0.5]);
  if (/\b(?:started|began|came on|appeared|developed)\s+(?:yesterday|last night)\b/.test(c)) ranges.push([0.5, 1.5]);
  return ranges;
}

const DOSE_UNIT_TO_MG = {
  g: 1000, gm: 1000, gms: 1000, gram: 1000, grams: 1000,
  mg: 1, mgs: 1, milligram: 1, milligrams: 1,
  mcg: 0.001, mcgs: 0.001, ug: 0.001, 'µg': 0.001, 'μg': 0.001, microgram: 0.001, micrograms: 0.001,
};

const DOSE_NON_DRUG = new Set([
  'take','taking','took','taken','about','around','dose','doses','over','with','from','only','just','each','every','some',
  'daily','once','twice','three','four','times','tablet','tablets','capsule','capsules','pill','pills','when','before','after',
  'morning','evening','night','bedtime','been','have','had','started','start','prescribed','doctor','day','days','week','weeks',
  'month','months','year','years','that','this','they','them','there','here','still','very','much','more','less','than','then',
  'really','think','guess','probably','maybe','around','roughly','exact','same','other','another','also','still','strength'
]);

const DOSE_RE_SOURCE = '(\\d+(?:\\.\\d+)?)\\s*(milligrams?|micrograms?|grams?|mcgs?|mgs?|ug|µg|μg|gms?|g)\\b';

function extractDoseMentions(text) {
  const c = canon(text);
  const out = [];
  const re = new RegExp(`\\b${DOSE_RE_SOURCE}`, 'gi');
  for (const m of c.matchAll(re)) {
    const unit = m[2].toLowerCase();
    const mult = DOSE_UNIT_TO_MG[unit];
    if (!mult) continue;
    out.push({ mg: Number(m[1]) * mult, index: m.index, end: m.index + m[0].length });
  }
  return out;
}

// Extract named drug + dose pairs across ordinary word orders and spelled-out or abbreviated units
// (e.g. "aspirin 75mg", "100 micrograms of levothyroxine", "levothyroxine tablets 100 micrograms", "folic acid at 5 milligrams").
function extractNamedDoses(text) {
  const c = canon(text);
  const pairs = [];
  const seen = new Set();
  const add = (rawDrug, mg) => {
    const drug = rawDrug.trim().replace(/\s+/g, ' ');
    if (!drug) return;
    const parts = drug.split(' ');
    if (parts.some(p => DOSE_NON_DRUG.has(p))) return;
    if (drug.length < 4 && !/^b12$/i.test(drug)) return;
    const key = drug + '|' + mg;
    if (!seen.has(key)) { seen.add(key); pairs.push({ drug, mg }); }
  };
  const drugPattern = '(?:folic\\s+acid|ferrous\\s+(?:fumarate|sulfate|sulphate)|sodium\\s+valproate|vitamin\\s+[a-z0-9]+|co-[a-z]{4,}|[a-z]{4,}(?:\\s+acid)?)';
  const filler = '(?:(?:,|at|a|the|of|dose|is|was|tablets?|capsules?|pills?|strength|around|about)\\s+){0,3}';
  // Pattern 1: "<drug> [filler] <num><unit>"
  const p1 = new RegExp(`\\b(${drugPattern})\\s+${filler}${DOSE_RE_SOURCE}`, 'gi');
  for (const m of c.matchAll(p1)) {
    const mult = DOSE_UNIT_TO_MG[m[3].toLowerCase()];
    if (mult) add(m[1], Number(m[2]) * mult);
  }
  // Pattern 2: "<num><unit> [of / filler] <drug>"
  const p2 = new RegExp(`\\b${DOSE_RE_SOURCE}\\s+(?:(?:of|a|the|tablets?|capsules?|pills?)\\s+){0,2}(${drugPattern})\\b`, 'gi');
  for (const m of c.matchAll(p2)) {
    const mult = DOSE_UNIT_TO_MG[m[2].toLowerCase()];
    if (mult) add(m[3], Number(m[1]) * mult);
  }
  return pairs;
}

function dosesCompatible(mgA, mgB) {
  return Math.abs(mgA - mgB) <= Math.max(0.001, Math.max(mgA, mgB) * 0.05);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractLaterality(text) {
  const c = canon(text);
  const found = new Map();
  const re = new RegExp(`\\b(left|right|both)\\s+(?:sided?\\s+)?(${BODY_SITES.join('|')})s?\\b`, 'g');
  for (const m of c.matchAll(re)) {
    const site = m[2];
    if (!found.has(site)) found.set(site, new Set());
    found.get(site).add(m[1]);
  }
  return found;
}

const RECORD_BOILERPLATE_LINE = /^(?:dear gp:?|examination:?|investigation results:?|history if asked:?|social history:?|past medical history:?|medication history:?|family history:?|ideas:?|concerns:?|expectations:?|how to react:?|role summary:?|opening sentence:?|open history:?|bp|none recorded|you are(?:\s+[a-z]+){0,2})$/;

function isStandaloneRecordLine(cEv, rawSources) {
  if (!cEv || cEv.length < 2 || RECORD_BOILERPLATE_LINE.test(cEv)) return false;
  return rawSources.some(raw =>
    String(raw || '').split('\n').some(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('---')) return false;
      return canon(trimmed) === cEv;
    })
  );
}

function isTrivialEvidence(evidence, source, rawSources = []) {
  const cEv = canon(evidence);
  if (cEv === 'nkda') return false;
  if (isStandaloneRecordLine(cEv, rawSources)) return false;
  if (cEv.length < 6) return true;
  const words = cEv.replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean);
  const content = words.filter(w => !EVIDENCE_STOP.has(w) && w.length >= 2);
  // Reject trivial boilerplate like "You are" or "You are Sharon" when source has real content.
  if (canon(source).length > 80 && content.length < 2 && cEv.length < 14) return true;
  if (/^you are(?:\s+[a-z]+){0,2}$/.test(cEv) && canon(source).length > 80) return true;
  return false;
}

// High-precision contradiction check on a single continuous excerpt (never merged across unrelated excerpts).
export function contradictsEvidence(reply, evidence) {
  return contradictsExcerpts(reply, [evidence]);
}

const ONSET_STOP = new Set([
  'have','been','with','from','that','this','your','they','them','were','when','what','into','over','just','more','some','very','much','than','then','only','also','about','after','before','since','still',
  'started','began','came','appeared','developed','noticed','experiencing','having','feeling','past','last','ago','week','weeks','month','months','year','years','day','days','today','yesterday','morning','night','diagnosed'
]);

function extractClinicalSubjects(text) {
  return new Set(
    canon(text).replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/)
      .filter(w => w.length >= 4 && !ONSET_STOP.has(w) && !/^\d+$/.test(w))
  );
}

function durationsCompatible(repT, evT) {
  return evT.some(([eLo, eHi]) =>
    repT.some(([rLo, rHi]) => rHi >= eLo * 0.55 - 0.5 && rLo <= eHi * 1.65 + 0.5)
  );
}

export function contradictsExcerpts(reply, excerpts) {
  const cr = canon(reply);
  const cExcerpts = excerpts.map(e => canon(e));
  // 1. Per-excerpt checks (never concatenated, preventing cross-excerpt drug+dose or allergy merging).
  // Require both contradiction-freedom AND support for every numeric medication dose stated in the reply.
  const repNamedDoses = extractNamedDoses(cr);
  const repAllDoses = extractDoseMentions(cr);
  const exParsed = cExcerpts.map(ce => ({
    text: ce,
    namedDoses: extractNamedDoses(ce),
    allDoses: extractDoseMentions(ce),
  }));

  for (const rd of repNamedDoses) {
    const drugRe = new RegExp(`\\b${escapeRegExp(rd.drug)}\\b`, 'i');
    // Check explicit contradiction in any excerpt mentioning the same drug with a dose
    for (const ex of exParsed) {
      const sameDrug = ex.namedDoses.filter(ed => ed.drug === rd.drug);
      if (sameDrug.length && !sameDrug.some(ed => dosesCompatible(ed.mg, rd.mg))) {
        return 'medication-dose';
      }
    }
    // Require at least one single excerpt containing BOTH this drug and a compatible numeric dose
    // (rejects unsupported precision such as "Aspirin 75mg/100mg/400mg" when aspirin excerpt has no dose).
    const backed = exParsed.some(ex =>
      ex.namedDoses.some(ed => ed.drug === rd.drug && dosesCompatible(ed.mg, rd.mg)) ||
      (drugRe.test(ex.text) && ex.allDoses.some(ed => dosesCompatible(ed.mg, rd.mg)))
    );
    if (!backed) return 'medication-dose';
  }

  // Also reject unpaired numeric doses in the reply when no cited excerpt carries a compatible numeric dose.
  for (const d of repAllDoses) {
    if (!exParsed.some(ex => ex.allDoses.some(ed => dosesCompatible(ed.mg, d.mg)))) {
      return 'medication-dose';
    }
  }

  const repLat = extractLaterality(cr);
  const repHasAllergy = /\b(?:i'm|i am|have an?|got an?|been)\s+(?:allergic|allergy)\b/.test(cr)
    && !/\b(?:no|not|never)\s+(?:known\s+)?(?:drug\s+)?allerg/.test(cr);
  const repNoAllergy = /\b(?:no|not|never)\s+(?:known\s+)?(?:drug\s+)?allerg|\bno allergies\b/.test(cr);

  for (const ce of cExcerpts) {
    const evLat = extractLaterality(ce);
    for (const [site, rSides] of repLat) {
      const eSides = evLat.get(site);
      if (!eSides) continue;
      if ((eSides.has('right') && !eSides.has('left') && !eSides.has('both') && rSides.has('left') && !rSides.has('right')) ||
          (eSides.has('left') && !eSides.has('right') && !eSides.has('both') && rSides.has('right') && !rSides.has('left'))) {
        return 'laterality';
      }
    }
    const evNoAllergy = /\bnkda\b|\bno known(?: drug)? allerg/.test(ce);
    if (evNoAllergy && repHasAllergy) return 'allergy-polarity';
    const evHasAllergy = /\ballergic to\b/.test(ce) && !/\b(?:no|not|never)\b/.test(ce);
    if (evHasAllergy && repNoAllergy) return 'allergy-polarity';
  }

  // 2. Clause-aware onset/duration check across separate excerpts.
  const exWithDur = cExcerpts
    .map(ce => ({ durations: extractOnsetDurations(ce), subjects: extractClinicalSubjects(ce) }))
    .filter(x => x.durations.length > 0);
  if (exWithDur.length) {
    const replyClauses = cr.split(/[.;]+|,\s*(?=(?:and|but|so)\b)|\b(?:and|but)\b/).map(s => s.trim()).filter(Boolean);
    for (const clause of replyClauses) {
      const repT = extractOnsetDurations(clause);
      if (!repT.length) continue;
      const cSubj = extractClinicalSubjects(clause);
      const subjectMatched = exWithDur.filter(ex => [...cSubj].some(w => ex.subjects.has(w)));
      const pool = subjectMatched.length ? subjectMatched : exWithDur;
      if (!pool.some(ex => durationsCompatible(repT, ex.durations))) {
        return 'onset-duration';
      }
    }
  }
  return null;
}

// Non-blocking shadow check for softer negation/medication suspects logged for review without rejecting turns.
export function shadowContradiction(reply, evidence) {
  const cr = canon(reply).replace(/^(?:no|yes|well|oh|actually)[,\s]+/, '');
  const ce = canon(evidence);
  // Check explicit negation of a named medication from evidence (excluding double negation like "not to stop")
  for (const { drug } of extractNamedDoses(ce)) {
    const idx = cr.indexOf(drug);
    if (idx >= 0) {
      const pre = cr.slice(Math.max(0, idx - 28), idx);
      if (/\b(?:not taking|don't take|do not take|never taken|stopped taking|stopped the)\b/.test(pre) && !/\bnot to stop\b/.test(pre)) {
        return 'medication-negation:' + drug;
      }
    }
  }
  return null;
}

// A compound social response is common once the doctor has offered something useful.
// Accept only whole, fact-free clauses. A clinical claim appended to "yes, please"
// still needs genuine case evidence. These phrases validate speech; they never generate it.
const socialWords = new Set(['hello', 'hi', 'doctor', 'please', 'sorry', 'yes', 'yeah', 'no', 'okay',
  'ok', 'right', 'alright', 'all right', 'i see', 'thanks', 'thank you', 'thank you very much',
  'of course', 'i understand', 'i can do that', 'what happens next', 'what do you mean',
  'what would you like to know', 'what else would you like to know', 'what do you need to know',
  'what else do you need to know', 'mm-hm', 'mhm', 'pardon', 'good morning', 'good afternoon',
  'good evening', 'bye', 'goodbye', 'sure', 'go ahead', 'please go ahead', 'ask away',
  'thanks doctor', 'thank you doctor', 'take care', 'not at all', 'no problem', 'fair enough',
  'got it', 'i appreciate that']);
const socialPhrases = [
  /^(?:i couldn't|i could not|i can't|i cannot) (?:really )?(?:tell|remember|say)(?: at the time| for certain| for sure)?$/,
  /^(?:i'm|i am) (?:still )?not sure(?: yet| about that| to be honest)?$/,
  /^(?:not that i(?:'m| am) aware of|not that i know of|not as far as i know)$/,
  /^i (?:don't|do not) (?:really )?(?:know|remember)(?: when| for sure| for certain)?$/,
  /^i (?:couldn't|could not) (?:say|tell you)(?: for sure| for certain)?$/,
  /^i (?:can't|cannot) (?:remember|recall|say)(?: when (?:it|that) started| the exact (?:date|time))?(?: off the top of my head)?$/,
  /^(?:yes,?\s+)?(?:please\s+)?go ahead$/,
  /^(?:sure|yes|of course),?\s+(?:ask away|what would you like to know|what else (?:do you need to know|would you like to ask))$/,
  /^(?:i'll|i will) do that$/,
  /^(?:can|could) i (?:think about it|have a moment)$/,
  /^(?:i'd|i would) (?:like|rather|prefer) (?:a (?:moment|minute) to think|to think (?:about it|(?:it|this) over)|think (?:about it|(?:it|this) over))$/,
  /^(?:i need|give me) (?:a (?:moment|minute)|some time) to think$/,
  /^(?:that|it) (?:helps|makes sense|sounds (?:fine|good|okay|alright|all right))$/,
  /^that(?: would|'d) (?:help|be (?:fine|good|helpful))$/,
  /^i(?:'d| would) (?:like|appreciate|prefer) that$/,
  /^i(?:'d| would) feel (?:safer|better|happier) (?:with that|that way|going that way)$/,
  /^let(?:'s| us) (?:try that|give (?:it|that) a (?:try|go))$/,
  /^(?:that's|that is|it's|it is) a relief(?: to have a plan)?$/,
  /^(?:i'm|i am) (?:happy|okay|fine) with that$/,
  /^(?:could|can|would) you (?:say that again|repeat that|explain what you mean)$/,
];

function isClinicalOrHistoryQuestion(doctorText) {
  const c = canon(doctorText);
  if (!c) return false;
  if (/\b(?:if|whether)\s+you(?:'ve|'re|\s+have|\s+had|\s+get|\s+got|\s+take|\s+took|\s+feel|\s+felt|\s+are|\s+were|\s+ever|\s+notice|\s+suffer)\b/.test(c)) {
    return true;
  }
  if (/\b(?:have you|did you|do you|are you|were you)\s+(?:ever\s+)?(?:had|have|get|got|take|taking|feel|feeling|notice|noticing|experiencing|suffer|allergic|smoke|drink|pregnant)\b/.test(c)) {
    return true;
  }
  if (/\?/.test(c) && /\b(?:chest pain|shortness of breath|breathless|headache|dizzy|dizziness|faint|fainted|palpitations|fever|cough|rash|bleeding|nausea|vomiting|diarrhoea|weight loss|pain|symptoms?|medications?|tablets?|allerg(?:y|ies|ic)|family history|smoke|smoking|alcohol|pregnant|periods?)\b/.test(c)) {
    return true;
  }
  return false;
}

function isPurePermissionPrompt(doctorText) {
  const c = canon(doctorText);
  if (!c || isClinicalOrHistoryQuestion(c)) return false;
  return /\b(?:is it (?:okay|ok|alright|all right)|would you mind|do you mind|may i|can i|could i)\s+(?:if i\s+)?(?:ask(?: you)?|go through|explain|talk|check|run through|continue|carry on|share)\b/.test(c);
}

function isSimpleReaction(reply, doctorText = '') {
  const clauses = normal(reply).toLowerCase().replace(/[’‘]/g, "'")
    .replace(/,?\s+(?:doc|to be honest)(?=[.!?,]|$)/g, '')
    .replace(/^(okay|ok|right|alright|thanks|thank you)\s+(?=i understand\b|thank you\b|goodbye\b)/, '$1, ')
    .replace(/^(hello|hi|good morning|good afternoon|good evening|okay|ok|right|alright|i see|thanks|thank you) doctor\b/, '$1, doctor')
    .replace(/^sorry (what do you mean|(?:could|can|would) you\b)/, 'sorry, $1')
    .replace(/^(yes|yeah|no) (please|thanks|thank you|go ahead|of course)\b/, '$1, $2')
    .split(/[,.!?]+/).map(s => s.trim()).filter(Boolean);
  if (!clauses.length || clauses.length > 4) return false;
  if (!clauses.every(c => socialWords.has(c) || socialPhrases.some(pattern => pattern.test(c)))) return false;
  const hasPermissionOrPolarity = clauses.some(clause =>
    /^(?:yes|yeah|no|sure|of course|go ahead|please go ahead|ask away|please|what would you like to know|what else would you like to know)$/.test(clause)
  );
  // Reject stock consent/assent ("Yes, please", "Yes, of course...") when doctor asked a clinical/symptom question.
  if (hasPermissionOrPolarity && isClinicalOrHistoryQuestion(doctorText)) return false;
  // A bare yes/no could be asserting a symptom. Only allow it without case evidence
  // when it forms a clear social response such as "Yes, please" or "No, thank you".
  if (clauses.some(clause => /^(?:yes|yeah|no)$/.test(clause))) {
    return clauses.some(clause => /^(?:please|thanks|thank you|thank you doctor|thanks doctor|go ahead|please go ahead|of course|ask away|what would you like to know|what else would you like to know|that |that'd |i(?:'d| would| will|'ll) |i can do that|let's |let us |what happens next)/.test(clause));
  }
  return true;
}

const STANDALONE_ACK_OR_EMOTION_RE = /^(?:okay|ok|alright|all right|right|sure|fine|sounds good|sounds fine|makes sense|i understand|got it|thank you|thanks|please|go ahead|yes please|please do|of course|no problem|that's fine|that's helpful|glad to hear it|i'm fine|i'm okay|i'm ok|i'm ready|i'm glad|i'm relieved|i'm worried|i'm scared|i'm frightened|i'm nervous|i'm anxious|i am worried|i am scared|i am frightened|i am nervous|i am anxious|i appreciate that|doctor)(?:[\s,]+(?:doctor|please|thank you|thanks|go ahead|okay|ok))?$/;

const LOGISTICS_VOCAB = new Set([
  'i','im','ive','ill','id','me','my','we','us','our','you','youll','youre','youve','youd','your','they','them','it','this','that','there','here',
  'a','an','the','and','or','for','to','of','in','on','at','by','with','from','about','into','until','till','before','after','within',
  'is','am','are','was','were','be','do','does','did','dont','doesnt','didnt','have','has','havent','hasnt','will','would','can','could','should','need','want',
  'what','when','where','who','which','how','why','whether','if','long','much','many','anything','something','everything','else','either','first',
  'wait','waiting','stay','get','getting','go','going','come','coming','take','taking','bring','bringing','pick','send','sending','arrange','arranging',
  'call','calling','ring','ringing','phone','hear','heard','expect','arrive','arriving','now','today','later','soon','home','back','away','straight',
  'ambulance','paramedics','paramedic','999','111','hospital','ae','emergency','clinic','surgery','gp','doctor','appointment','ward',
  'test','tests','scan','scans','blood','bloods','result','results','letter','prescription','chemist','pharmacy','medicine','tablets',
  'okay','ok','right','so','just','roughly','about','hours','hour','minutes','minute','days','day','someone','anyone','nobody',
  'sorry','sure','clear','check','clarify','mean','meant','again','not'
]);

const LOGISTICS_TOPICS = [
  ['ambulance', 'paramedics', 'paramedic', '999'],
  ['hospital', 'ae', 'emergency', 'ward', 'admitted', 'admission'],
  ['surgery', 'clinic', 'gp', 'appointment'],
  ['test', 'tests', 'scan', 'scans', 'blood', 'bloods', 'result', 'results'],
  ['prescription', 'chemist', 'pharmacy', 'medicine', 'tablets']
];

// Keep polarity tokens (not/havent/dont/never/unless/without) and speaker pronouns OUT of stopwords
// so negated conditions and speaker responsibility are never erased during safety-net read-back checks.
const PLAN_CLAUSE_STOPWORDS = new Set([
  'i','im','ive','ill','id','me','my','we','us','our','you','youll','youre','youve','youd','your','they','them','it','its','this','that','these','those',
  'a','an','the','and','or','but','so','if','when','while','until','till','then','once','as','for','to','of','in','on','at','by','with','from','about','back','out','within',
  'is','am','are','was','were','be','been','being','do','does','did','have','has','had',
  'will','would','can','could','should','going','gonna','okay','ok','alright','right','sure','please','sorry','thanks','thank','doctor'
]);

const SAFETY_ACTION_KEYS = ['999', '111', 'call', 'ring', 'phone', 'wait', 'ambulance', 'hospital', 'ae', 'surgery', 'gp', 'emergency', 'go', 'come', 'stay', 'arrange'];
const SAFETY_TIMING_KEYS = ['hour', 'hours', 'minute', 'minutes', 'day', 'days', 'before', 'after', 'within', 'until', 'till', 'today', 'tonight', 'tomorrow', 'morning', 'evening'];
const PATIENT_ASSERTION_RE = /(?:^|[,;.!?]\s*|\b(?:and|but|so|though|because)\s+)(?:i\s+(?:have|had|get|got|take|took|feel|felt|don't have|haven't had|never had|don't take|stopped)|i(?:'m| am)\s+(?:having|taking|allergic))\b/;

function clauseWords(text) {
  return canon(text).replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean).map(w => w.replace(/'/g, ''));
}

function isLogisticalQuestionClause(clause, docText) {
  if (!clause.endsWith('?')) return false;
  const cClause = canon(clause);
  // A rising intonation on a stated undertaking still needs its action and trigger checked.
  if (/^(?:(?:so|okay|right)[, ]+)*(?:i'll|i will|i should|i need to)\b/.test(cClause)) return false;
  if (/^(?:so )?(?:you'll call me back|i don't need to ring you first)\?$/.test(cClause))
    return /\b(?:i'll|i will|we'll|we will) (?:call|ring|phone) you(?: back)?\b/.test(canon(docText));
  if (PATIENT_ASSERTION_RE.test(cClause) && !STANDALONE_ACK_OR_EMOTION_RE.test(cClause.replace(/[?.!]+$/, '').trim())) {
    return false;
  }
  const words = clauseWords(clause);
  if (words.length < 3) return false;
  if (!words.every(w => LOGISTICS_VOCAB.has(w))) return false;
  const docWords = new Set(clauseWords(docText));
  const wordSet = new Set(words);
  for (const group of LOGISTICS_TOPICS) {
    if (group.some(term => wordSet.has(term)) && group.some(term => docWords.has(term))) return true;
  }
  // Allow destination deictic questions like "How will I get there?" when doctor mentioned a physical destination.
  if (wordSet.has('there') && /\b(?:how|when|who|where)\b/.test(cClause)) {
    const destTerms = ['hospital', 'ae', 'clinic', 'surgery', 'ambulance', 'ward', 'emergency', 'pharmacy', 'chemist'];
    if (destTerms.some(term => docWords.has(term))) return true;
  }
  // Allow timing/waiting logistics questions like "How long will I wait?" when doctor mentioned wait/call/ring/hear/ambulance/hospital.
  if ((wordSet.has('wait') || wordSet.has('waiting') || wordSet.has('long') || wordSet.has('hear')) &&
      /\b(?:how|when|who|where|should|will|do|can)\b/.test(cClause)) {
    const waitTerms = ['wait', 'call', 'ring', 'phone', 'hear', 'ambulance', 'hospital', 'surgery', 'appointment', 'results'];
    if (waitTerms.some(term => docWords.has(term))) return true;
  }
  return false;
}

const SAFETY_PLAN_SYNONYMS = {
  worse: ['worse', 'unwell'],
  unwell: ['unwell', 'worse'],
  hear: ['hear', 'heard', 'know'],
  heard: ['hear', 'heard', 'know'],
  blackout: ['blackout', 'black', 'out'],
  black: ['black', 'blackout'],
  ambulance: ['ambulance', 'paramedics', 'paramedic'],
  paramedics: ['paramedics', 'paramedic', 'ambulance'],
  paramedic: ['paramedic', 'paramedics', 'ambulance'],
  call: ['call', 'ring', 'phone', 'arrange'],
  ring: ['ring', 'call', 'phone'],
  calling: ['call', 'ring', 'phone', 'calling'],
  ringing: ['ring', 'call', 'phone', 'ringing'],
};

function matchesDocWord(word, docWords, allowWaitWithoutTiming = false) {
  if (docWords.has(word)) return true;
  if (word === 'wait' && allowWaitWithoutTiming && (docWords.has('ambulance') || docWords.has('paramedics') || docWords.has('paramedic'))) {
    return true;
  }
  const alts = SAFETY_PLAN_SYNONYMS[word];
  return Array.isArray(alts) && alts.some(alt => docWords.has(alt));
}

function splitDoctorPlanClauses(doctorText) {
  const sentences = normal(doctorText).split(/[.!?;]+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const s of sentences) {
    const parts = s
      .split(/(?:,\s*|\s+)(?:or|and)\s+(?=if\b|when\b|unless\b)/i)
      .flatMap(p => p.split(/(?:,\s*|\s+)and\s+(?=(?:i(?:'|’)ll|i will|let you know|please\s+(?:ring|call)|you\s+(?:should|can|need\s+to)\s+(?:ring|call)|(?:ring|call)\s+(?:999|111|the\s+surgery|back))\b)/i))
      .flatMap(p => p.split(/(?:,\s*|\s+)or\s+(?=(?:please\s+(?:ring|call)|(?:ring|call)\s+(?:999|111|the\s+surgery|back))\b)/i))
      .flatMap(p => p.split(/(?<=\b(?:999|111|away|hospital|surgery|ambulance))\s+(?=if\b)/i))
      .map(x => x.trim())
      .filter(Boolean);
    out.push(...parts);
  }
  return out;
}

function resolveClauseActor(cText, speaker) {
  if (speaker === 'doctor') {
    const doctorActs = /\b(?:i'll|i will|i'm going to|i am going to|i can|we'll|we will)\s+(?:arrange|call|ring|phone|send|book|organise|organize|get|sort)\b/.test(cText);
    const patientDirected = /\b(?:otherwise|please\s+(?:ring|call|phone|go|wait|come|stay)|you\s+(?:should|can|could|need\s+to|must|will|'ll|have\s+to)\s+(?:ring|call|phone|go|wait|come|stay))\b/.test(cText)
      || (!doctorActs && /\b(?:call|ring|phone)\s+(?:999|111|the\s+surgery|us|me|back)\b/.test(cText));
    if (patientDirected) return 'patient';
    if (doctorActs) return 'doctor';
    return 'patient';
  }
  // speaker === 'patient'
  if (/\b(?:you'll|you will|you're going to|you are going to|you can|are you going to|will you)\s+(?:arrange|call|ring|phone|send|book|organise|organize|get)\b/.test(cText)) {
    return 'doctor';
  }
  return 'patient';
}

function extractConditionMeta(cText) {
  const hasCondition = /\b(?:if|unless|otherwise|when|in case|until|till|before|after)\b/.test(cText);
  const negated = /\b(?:otherwise|unless|without|never|not|dont|doesnt|didnt|havent|hasnt|wont|cant|cannot)\b|n't\b/.test(cText);
  return { hasCondition, negated };
}

const POLARITY_WORDS = new Set(['not', 'dont', 'doesnt', 'didnt', 'havent', 'hasnt', 'wont', 'cant', 'cannot', 'never', 'unless', 'without']);

function isMatchedSafetyClause(clause, doctorClauses) {
  const cClause = canon(clause)
    .replace(/^(?:yes|yeah|okay|ok|alright|all right|sure)\s*,\s*/, '')
    .replace(/[?.!]+$/, '')
    .trim();
  if (!cClause) return false;
  // Reject speaker-swapped directives (e.g. patient telling doctor "You should call 999") or clinical assertions.
  if (/\byou\s+(?:should|must|need\s+to|ought\s+to|had\s+better)\b/.test(cClause)) return false;
  if (PATIENT_ASSERTION_RE.test(cClause)) return false;
  const repWords = clauseWords(cClause);
  const repContent = repWords.filter(w => !PLAN_CLAUSE_STOPWORDS.has(w) && !POLARITY_WORDS.has(w));
  if (repContent.length < 2) return false;
  const repActions = repContent.filter(w => SAFETY_ACTION_KEYS.includes(w));
  if (!repActions.length) return false;
  const repTimings = repContent.filter(w => SAFETY_TIMING_KEYS.includes(w));
  const repTopics = repContent.filter(w => !SAFETY_ACTION_KEYS.includes(w) && !SAFETY_TIMING_KEYS.includes(w));
  const allowWaitWithoutTiming = repTimings.length === 0;
  const repActor = resolveClauseActor(cClause, 'patient');
  const repMeta = extractConditionMeta(cClause);
  const isWaitForTransport = repActions.includes('wait') && !repActions.some(a => /^(?:999|111|call|ring|phone|arrange|go|come)$/.test(a));

  for (const docClause of doctorClauses) {
    const cDoc = canon(docClause);
    const docWords = new Set(clauseWords(cDoc));
    const docActor = resolveClauseActor(cDoc, 'doctor');
    const docMeta = extractConditionMeta(cDoc);
    // Preserve actor responsibility (except patient waiting for doctor's ambulance).
    if (!isWaitForTransport && repActor !== docActor) continue;
    // Preserve condition presence (reject dropped conditions) and condition polarity (haven't vs have).
    if (docMeta.hasCondition && !repMeta.hasCondition) continue;
    if (repMeta.hasCondition !== docMeta.hasCondition && !(isWaitForTransport && !repMeta.hasCondition)) continue;
    if (repMeta.negated !== docMeta.negated) continue;
    if (repMeta.hasCondition && clauseWords(cDoc).some(w => SAFETY_TIMING_KEYS.includes(w) && !repWords.includes(w))) continue;
    // Every content word in the reply clause must come from this single doctor sub-clause.
    if (!repContent.every(w => matchesDocWord(w, docWords, allowWaitWithoutTiming))) continue;
    // Ordering words ("before", "after", "within", "until", "till") must also appear in this same doctor sub-clause.
    const orderWords = repWords.filter(w => /^(?:before|after|within|until|till)$/.test(w));
    if (!orderWords.every(w => docWords.has(w))) continue;
    if (!repActions.some(w => matchesDocWord(w, docWords, allowWaitWithoutTiming))) continue;
    if (repTimings.length && !repTimings.every(w => matchesDocWord(w, docWords, false))) continue;
    if (repTopics.length && !repTopics.every(w => matchesDocWord(w, docWords, allowWaitWithoutTiming))) continue;
    return true;
  }
  return false;
}

function isDoctorPlanReaction(reply, doctorText) {
  const raw = normal(reply);
  if (!doctorText || !raw || raw.length > 240) return false;
  const cReply = canon(raw);
  // Reject bare yes/no polarity or personal symptom/history/medication/barrier assertions.
  if (/^(?:yes|yeah|no|nope|maybe|probably)(?:\s*,?\s*doctor)?[.!?]*$/.test(cReply)) return false;
  const sentences = raw.split(/(?<=[.!?])\s+|;+/).map(s => s.trim()).filter(Boolean);
  if (!sentences.length || sentences.length > 3) return false;
  const clauses = sentences.flatMap(s =>
    s.split(/(?:,\s*|\s+)(?:and|but)\s+(?=(?:i(?:'|’)ll|i will|i(?:'|’)d|ring|call|wait|go|come|stay)\b)/i).map(x => x.trim()).filter(Boolean)
  );
  const doctorClauses = splitDoctorPlanClauses(doctorText);
  let hasActionOrLogistics = false;
  for (const clause of clauses) {
    const clean = canon(clause).replace(/[?.!]+$/, '').trim();
    if (!clean) continue;
    if (STANDALONE_ACK_OR_EMOTION_RE.test(clean)) {
      if (isClinicalOrHistoryQuestion(doctorText) && /^(?:yes|yeah|sure|of course|go ahead|please)/.test(clean)) return false;
      continue;
    }
    if (isLogisticalQuestionClause(clause, doctorText) || isMatchedSafetyClause(clause, doctorClauses)) {
      hasActionOrLogistics = true;
      continue;
    }
    return false;
  }
  return hasActionOrLogistics;
}

function asksAboutDoctorsWords(reply, evidence, doctorText) {
  if (!doctorText || !evidence || evidence.length > 90) return false;
  const words = value => (canon(value).match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) || []).join(' ');
  const term = words(evidence);
  if (!term || !(' ' + words(doctorText) + ' ').includes(' ' + term + ' ')) return false;
  const question = canon(reply).replace(/^(?:sorry|doctor),?\s+/, '').replace(/[?.!]$/, '');
  const match = question.match(/^what (?:do|did) you mean by (.+?)$/)
    || question.match(/^(?:do|did) you mean (.+?)$/)
    || question.match(/^when you (?:say|said) (.+?),? what does that mean$/);
  return !!match && words(match[1].replace(/^['"](.+)['"]$/, '$1')) === term;
}

// These two locked briefs explicitly make acceptance conditional. Check what the GP
// actually offered, including earlier turns, before delivering a bare agreement.
function unresolvedDecision(c, reply, doctorText, turns) {
  if (!['Acute_MI_2_Ben_Barker.md', 'Possible_Cancer_Referral_Dilemma_Samantha_Barnes.md'].includes(c.file)) return null;
  const answer = canon(reply);
  const plainAssent = /^(?:(?:yes|yeah|okay|ok|right|sure|of course|alright|fine|that sounds (?:fine|good)|i understand|i'm happy with that|i agree|i'll (?:go|do that)|i can do that|thank you|doctor)[,.! ]*)+$/;
  const explicitCommitment = /\b(?:i(?:'ll| will| agree to| am happy to|'m happy to)|happy to)\s+(?:go\s+(?:in|into hospital|to hospital)|cancel\s+(?:the|my|our)\s+(?:trip|holiday)|keep\s+(?:the|my)\s+appointment)\b/;
  // Reuse the same social vocabulary that can deliver an acceptance without evidence.
  // Exclude uncertainty, refusals, hesitation and questions before treating it as assent.
  const socialAssent = isSimpleReaction(reply, doctorText) && /\b(?:yes|sure|of course|fine|good|sounds|makes sense|agree|happy|can do|will do|works for me)\b/.test(answer)
    && !/\b(?:no|not|don't|can't|couldn't|rather|prefer|moment|minute|think|unsure|sorry|pardon|bye|goodbye)\b/.test(answer);
  if ((!socialAssent && !plainAssent.test(answer) && !explicitCommitment.test(answer)) || /[?]|\b(?:but|if|once|unless|provided|as long as|worried|rather|before|however|though|although|who will|who would|what about|can't|cannot|won't|don't|not)\b/.test(answer)) return null;
  let doc = canon(doctorText);
  if (/^(?:how does that sound|would that (?:be (?:okay|alright)|work)|what do you think|is that (?:okay|alright))[?.! ]*$/.test(doc)) {
    const previous = turns.filter(t => t.role === 'doctor' && t.text !== doctorText).at(-1);
    doc = canon(previous?.text) + ' ' + doc;
  }
  if (isPurePermissionPrompt(doc) || /\b(?:have you (?:ever|been)|when (?:did|was)|do you remember)\b/.test(doc)) return null;
  const statements = [...turns.filter(t => t.role === 'doctor').map(t => t.text), doctorText]
    .flatMap(t => canon(t).split(/[.!?;]+/)).map(t => t.trim()).filter(Boolean);
  if (c.file.startsWith('Acute_MI_2_')) {
    if (!/only go into hospital if/.test(canon(c.actor)) || !/\b(?:hospital|ambulance|admission|go in)\b/.test(doc + ' ' + answer)) return null;
    const support = statements.some(t => /\b(?:minnie|your wife)\b/.test(t) && /\b(?:today|now|straight away|while you)\b/.test(t)
      && /\b(?:arrange|organise|get someone|stay with|look after|sit with|send someone|care (?:for|in place))\b/.test(t)
      && !/\b(?:can't|cannot|unable|won't|might|could you|can you|if we can|whether|no one|nobody|not able|not possible|no care)\b/.test(t));
    if (!support) return "Who would stay with Minnie while I'm in hospital?";
    const seriousness = statements.some(t => /\b(?:die|death|fatal|kill you|life.threatening|another heart attack|further heart attack)\b/.test(t) && !/\b(?:no risk|not (?:a risk|at risk|life.threatening)|won't|cannot)\b/.test(t));
    if (!seriousness) return "The pain's gone now. What might happen if I stayed at home?";
  } else {
    if (!/unless the gp mentions/.test(canon(c.actor)) || !/\b(?:referral|appointment|holiday|cancel|trip)\b/.test(doc + ' ' + answer)) return null;
    if (/\b(?:delay|postpone|put off|after (?:your|the) holiday|cancel (?:the|your) referral)\b/.test(doc) && !/cancel (?:my|our|the) holiday/.test(answer)) return null;
    const explained = statements.some(t => /cancer/.test(t) && /higher|high risk|quite high|significant|more (?:likely|concerning)|concerning|suspicious/.test(t) && !/\b(?:not|isn't|wasn't|no higher)\b/.test(t));
    if (!explained) return "I was told it was probably nothing. What would it mean if I waited until after the holiday?";
  }
  return null;
}

// On an unsolicited emergency read-back, clarify a failed instruction straight
// away. Never speak the draft or imply the caller has understood it.
export function emergencyClarification(doctorText, reason, turns = [], raw = '') {
  if (!['null-evidence-rejected','plan-readback'].includes(reason) || isPlanTeachBack(doctorText,turns)) return null;
  if (reason==='null-evidence-rejected') {
    let draft = '';
    try { draft = canon(decode(raw)?.reply); } catch { return null; }
    if (!/\b(?:i'll|i will|i should|i need to) (?:call|ring|dial|phone)\b/.test(draft)) return null;
  }
  const doc=canon(doctorText);
  if (!/\bif\b/.test(doc) || /\b(?:have you|did you|do you have|are you taking)\b/.test(doc)) return null;
  if (/\b(?:call|ring|dial) 999\b/.test(doc)) return 'Sorry, when exactly would we need to call 999?';
  if (/\bcall (?:an|the) ambulance\b/.test(doc)) return "Sorry, if that happens, who'll call the ambulance?";
  return null;
}

export function closingClarification(doctorText, reason, turns = []) {
  if (isPlanTeachBack(doctorText,turns)) return "Could you go over what you'd like me to do again?";
  if (!['null-evidence-rejected','evidence-not-in-case','evidence-too-short','plan-readback'].includes(reason)) return null;
  const doc = canon(doctorText);
  if (/^(?:(?:okay|ok|right|thanks|thank you|take care|goodbye|bye(?: bye)?|doctor)[,.! ]*)+$/.test(doc) && /\b(?:bye|goodbye|take care)\b/.test(doc))
    return "Thank you, doctor. Goodbye.";
  if (/\b(?:have you (?:had|got)|do you (?:have|take)|are you (?:having|taking))\b/.test(doc)) return null;
  const plan = /\b(?:repeat back|talk me through|tell me (?:again |in your own words )?what you|if you (?:haven't heard|feel worse)|call 999|ring the surgery|call you back|arrange an ambulance)\b/;
  const lastPlan = turns.filter(t => t.role === 'doctor').slice(-2,-1)[0]?.text;
  if (plan.test(doc) || (plan.test(canon(lastPlan)) && /\b(?:is that clear|make sense|any (?:other )?questions|anything else|understand the plan)\b/.test(doc)))
    return "Could you go over what you'd like me to do again?";
  return null;
}

const TEACH_BACK = /\b(?:repeat (?:it |that |the plan )?back|talk me through (?:the plan|what you)|in your own words|tell me what you(?:'ll| will| would) do)\b/;

function isPlanTeachBack(doctorText, turns) {
  const doc = canon(doctorText);
  if (!TEACH_BACK.test(doc)) return false;
  if (/\b(?:your symptoms|your story|how you feel|what happened|what brings you)\b/.test(doc)) return false;
  if (!doc.includes('in your own words') || /\b(?:the plan|what you(?:'ll| will| would) do|next steps)\b/.test(doc)) return true;
  return /\b(?:call|ring|phone|arrange|appointment|review|take|start|stop|hospital|ambulance|999|111)\b/.test(canon(readBackPlan(doctorText,turns)));
}

function readBackPlan(doctorText, turns) {
  if (!TEACH_BACK.test(canon(doctorText))) return doctorText;
  // An isolated request to repeat the plan refers to the preceding doctor turn.
  // If the doctor gives fresh instructions in this turn they supersede the old plan.
  if (/\b(?:999|111|ambulance|surgery|hospital|call you|ring you)\b/.test(canon(doctorText))) return doctorText;
  const doctors = turns.filter(t => t.role === 'doctor');
  if (doctors.at(-1)?.text === doctorText) doctors.pop();
  return doctors.at(-1)?.text || doctorText;
}

function evidenceError(code, evidence) {
  const shape = evidence === null ? 'null'
    : Array.isArray(evidence) ? 'array-' + evidence.length
    : typeof evidence === 'string' ? 'string-' + evidence.length + (/\.{3}|…/.test(evidence) ? '-ellipsis' : '')
    : typeof evidence;
  return Object.assign(Error('The patient reply did not pass the case check.'), {code, shape});
}

// Patients can revisit a wait discussed several turns ago. Keep this route
// restricted to questions with no new symptoms, promised actions or timings.
function revisitsWaiting(reply, doctorText, turns) {
  const questions=canon(reply).replace(/^(?:okay|right|thanks|thank you)[,.! ]+/, '').split(/(?<=\?)\s+/);
  const wait=/^(?:and |so )?how long (?:will|would|does|might) (?:the |that |my )?(?:specialist referral|referral|appointment|wait) (?:usually )?(?:take|be)\?$/;
  const interim=/^(?:and |so )?(?:who (?:should|do|can) i (?:call|contact|ring)|what (?:should|do|can) i do|what) if (?:i (?:feel|get)|things get) worse(?: before then| in the meantime| while i'm waiting)?(?: but it's not quite an emergency)?\?$/;
  if (questions.length>2 || !questions.every(q=>wait.test(q)||interim.test(q))) return false;
  const context=[doctorText,...turns.filter(t=>t.role==='doctor').map(t=>t.text)];
  return context.some(t=>/\b(?:refer|referral|specialist|appointment)\b/.test(canon(t)));
}

export function patientReply(raw, c, onShadow, doctorText = '', turns = [], onRoute) {
  const obj = decode(raw);
  const reply = typeof obj?.reply === 'string' ? normal(obj.reply) : '';
  const evidence = obj?.evidence;
  const routine = typeof obj?.routine === 'string' ? obj.routine.trim().toLowerCase() : null;
  function accepted(route) {
    onRoute?.(route + (routine ? ':' + routine.slice(0, 24) : ''));
    return reply;
  }
  const invalidStyle = !reply || reply.length > 1200 ||
      /(?:as an ai|examiner marking|candidate should|role player instructions|^\s*(doctor|examiner|patient):|^(?:you(?:'|’)re absolutely right|that(?:'|’)s an excellent question|great question[!.]|certainly[,!]))/i.test(reply);
  if (invalidStyle) throw evidenceError('reply-format', evidence);
  if (revisitsWaiting(reply,doctorText,turns)) return accepted('waiting-question');
  const teachBack = isPlanTeachBack(doctorText,turns);
  const plan = teachBack ? readBackPlan(doctorText,turns) : doctorText;
  const volunteersCallback = evidence != null && evidence !== '' && /\b(?:i'll|i will|i should|i need to) (?:call|ring|phone)\b/.test(canon(reply))
    && /\b(?:if|when|unless)\b/.test(canon(plan)) && /\b(?:call|ring|phone)\b/.test(canon(plan));
  if (teachBack) {
    const question = /^(?:sorry,? )?(?:could|can|would) you (?:say that again|repeat (?:that|the plan)|go over (?:that|the plan)(?: again)?|explain what you mean)\??$/.test(canon(reply));
    if (question) return accepted('clarification');
    if (!isDoctorPlanReaction(reply,plan)) throw evidenceError('plan-readback',evidence);
    if (!/^[^.!?]+\?$/.test(reply)) {
      const branches = splitDoctorPlanClauses(plan).filter(part => /\b(?:if|unless|when)\b/i.test(part) && /\b(?:call|ring|phone)\b/i.test(part));
      const spoken = reply.split(/[.!?;]+|\s+and\s+(?=if\b|i['’]ll\b)/i);
      if (branches.some(part => !spoken.some(line => isMatchedSafetyClause(line,[part])))) throw evidenceError('plan-readback',evidence);
    }
    return accepted('plan');
  }
  if (volunteersCallback) {
    // Validate only the volunteered callback clause(s) against the doctor's plan so a valid
    // case-evidenced concern in another clause (e.g. Minnie's care) is never discarded.
    const doctorClauses = splitDoctorPlanClauses(plan);
    const replyClauses = normal(reply)
      .split(/(?<=[.!?])\s+|;+|,\s*(?=(?:but|though|although|however|and\s+(?:i['’]m|i\s+am|i\s+don't|i\s+can't|my|we))\b)/i)
      .flatMap(s => s.split(/(?:,\s*|\s+)(?:and|but)\s+(?=(?:i(?:'|’)ll|i will|i(?:'|’)d|ring|call|phone)\b)/i))
      .map(s => s.trim()).filter(Boolean);
    const callbackClauses = replyClauses.filter(cl => /\b(?:i'll|i will|i should|i need to|ring|call|phone)\b/.test(canon(cl)) && /\b(?:call|ring|phone|999|111)\b/.test(canon(cl)));
    if (!callbackClauses.length || !callbackClauses.every(cl => isLogisticalQuestionClause(cl, plan) || isMatchedSafetyClause(cl, doctorClauses))) {
      throw evidenceError('plan-readback', evidence);
    }
    if (callbackClauses.length === replyClauses.length && isDoctorPlanReaction(reply, plan)) return accepted('plan');
  }
  const reservation = unresolvedDecision(c, reply, doctorText, turns);
  if (reservation) {
    onRoute?.('case-reservation');
    return reservation;
  }
  if (evidence === null || evidence === '') {
    // Tags are advisory. Validate the actual spoken meaning and keep the caller's words.
    if (isSimpleReaction(reply, doctorText)) return accepted('social');
    if (isDoctorPlanReaction(reply, doctorText)) return accepted('plan');
    if (isPurePermissionPrompt(doctorText) && /^(?:sure,? )?ask (?:whatever you need|away)[.!]?$/i.test(reply)) return accepted('permission');
    if (/^how am i getting (?:over )?there[?]$/i.test(reply) && isLogisticalQuestionClause('How will I get there?', doctorText)) return accepted('transport');
  }
  if (typeof evidence === 'string' && asksAboutDoctorsWords(reply, normal(evidence), doctorText)) return accepted('clarification');
  if (evidence == null || evidence === '') throw evidenceError('null-evidence-rejected', evidence);

  const excerpts = Array.isArray(evidence) ? evidence : [evidence];
  if (!excerpts.length || excerpts.length > 3 || excerpts.some(quote => typeof quote !== 'string' || quote.length > 600)) {
    throw evidenceError('evidence-format', evidence);
  }
  // Match one continuous passage in a case source, excluding headings added for the model.
  // Line wrapping and smart quotes are typographic. Numbers and negation remain literal.
  const sources = [canon(c.brief), canon(c.actor)];
  const source = sources.join(' ');
  const validated = [];
  for (const quote of excerpts) {
    const rawQuote = normal(quote);
    let excerpt = rawQuote.replace(/^["“](.*)["”]$/, '$1');
    if (!sources.some(text => text.includes(canon(excerpt))) && /^['‘](.*)['’]$/.test(rawQuote)) {
      excerpt = rawQuote.slice(1, -1).trim();
    }
    if (isTrivialEvidence(excerpt, source, [c.brief, c.actor])) throw evidenceError('evidence-too-short', evidence);
    if (!sources.some(text => text.includes(canon(excerpt)))) throw evidenceError('evidence-not-in-case', evidence);
    validated.push(excerpt);
  }
  const reason = contradictsExcerpts(reply, validated);
  if (reason) throw evidenceError(reason, evidence);
  for (const quote of validated) {
    const suspect = shadowContradiction(reply, quote);
    if (suspect && onShadow) onShadow(suspect);
  }
  return accepted('case-evidence');
}

export const correctedHypertensionAttempt = '46736ec3-0b6f-4549-b73b-994034ddbe9c';
export const withdrawnEpisode = 'upg-472-e94437';
export const hypertensionTeachingNote = 'The brief records a normal urine dip and U&Es. It provides no urine albumin:creatinine ratio (ACR) result. Check whether an ACR is already documented and agree a practical collection plan if it is needed.';

export function studyReport(session) {
  const report = session?.report;
  if (session?.id !== correctedHypertensionAttempt || !report?.drill?.includes('urine ACR/dip')) return report;
  const example = 'The hospital urine dip and kidney blood tests were reassuring. I’ll check whether the separate urine protein test was done. If it wasn’t, let’s work out an easy way for you to get the sample to us.';
  return {
    ...report,
    correction: hypertensionTeachingNote,
    opportunity: 'At turn 60, distinguish the recorded urine dip from the separate urine ACR. Agree a sample plan around the patient’s housing and access barriers if the ACR is outstanding.',
    example,
    drill: 'Before discussing tests, name each completed test and its result, then name what remains unconfirmed. At the close, check the patient can explain how and where to provide any outstanding sample.',
    missedPreReadItems: (report.missedPreReadItems || []).filter(item => !item.toLowerCase().includes('urine dipstick')),
    rewrites: (report.rewrites || []).map(row => row.turn === 60 ? {
      ...row,
      better: example,
      why: 'Keeps the recent results in view while checking whether the separate urine ACR was done.',
    } : row),
    domains: {
      ...report.domains,
      d2: {
        ...report.domains.d2,
        missing: ['The discussion did not distinguish the documented dipstick from the urine ACR or confirm whether an ACR result was available.'],
        improve: [hypertensionTeachingNote],
      },
    },
  };
}

const CASE_SPECIFIC_RELATING_CRITERIA = {
  '025_Duty_of_Candour_Amanda_Coleman_caller.md': [
    'Acknowledges the caller’s fear of losing her job and finds out what support she needs to report the error promptly.',
    'Agrees who will escalate the incident and speak openly with the affected patient, checking that the caller can describe her next step.',
  ],
  '006_Insulin_Management_in_Type_2_Diabetes_Amir_Khan.md': [
    'Responds directly when the patient asks about tablets, exploring needle aversion, work concerns and the family experience behind his fear of complications.',
    'Explains the options and trade-offs in plain language and checks which next step the patient can realistically follow around work.',
  ],
  '016_Rectal_Bleeding_in_Adult_with_Learning_Disability_Philip_Gorman.md': [
    'Acknowledges the caller’s experience of burdensome cancer treatment and seeks Philip’s own wishes using communication that works for him.',
    'Explains what assessment could and could not commit Philip to, and checks how the caller can support his involvement.',
  ],
  '093_Unwell_Patient_On_Lithium_Karen_Miller.md': [
    'Acknowledges the fear of Parkinson’s prompted by family experience, then explains why the combination of symptoms and lithium needs prompt assessment.',
    'Checks how the patient can reach the assessment safely and asks her to confirm the immediate next step.',
  ],
  '019_Type_2_Diabetes_in_a_Gypsy_Traveller_Shawn_OLeary.md': [
    'Explores how a friend’s amputation shapes the patient’s reaction to the results, addressing his own risk without minimising the fear.',
    'Agrees how diabetes follow-up can work with his travel and contact arrangements, checking which option he can use.',
  ],
  '190_Abnormal_Thyroid_function_in_Patient_Taking_Carbimazole_Ann_Green.md': [
    'Links the discussion of thyroid results to the fatigue and time off work, and checks what the patient thinks the medication is doing.',
    'Explains what the medication and monitoring plan mean for her and checks that she knows the next step.',
  ],
  '254_Choking_in_a_Patient_with_Motor_Neurone_Disease_David_Church.md': [
    'Acknowledges the fear of choking again and what worsening symptoms may mean for the patient, allowing room for his priorities.',
    'Agrees which mealtime support is feasible and checks that the patient or supporter can explain what to do if choking recurs.',
  ],
  '066_Request_to_Amend_Medical_Records_Raj_Patel.md': [
    'Acknowledges the concern that the historical entry could affect employment and clarifies what the patient wants changed and why.',
    'Explains in plain language the difference between correcting an inaccurate record and documenting resolved illness, then agrees a next step.',
  ],
  '010_Depression_And_Firearms_Barry_Martins.md': [
    'Explores how work and the licence application affect the request to stop medication and responds without judgement.',
    'Explains the limits of confidentiality and the clinician’s role in the process, then checks the patient’s understanding of the agreed plan.',
  ],
  '244_Suspected_Drug_Reaction_in_a_Patient_with_Gout_Richard_Brentwood.md': [
    'Acknowledges that itching is disrupting sleep and responds directly to the patient’s suspicion about his new medicine.',
    'Explains why the rash needs the proposed assessment, checks for access barriers and asks what the patient will do if symptoms worsen.',
  ],
  '198_Unvaccinated_Child_with_Suspected_Whooping_Cough_David_Webster.md': [
    'Explores the parent’s vaccine concern without blame and distinguishes today’s cough advice from a future vaccination discussion.',
    'Explains what the parent can do now to protect their child and contacts, then checks their understanding of the next step.',
  ],
  '049_Accidental_Overdose_in_Patient_with_Memory_Concerns_Fred_Callaway.md': [
    'Acknowledges the patient’s fear that a medication mistake could mean dementia and discusses the incident without blame.',
    'Checks the patient’s preferences for practical support with medicines and agrees who will help, seeking consent before involving others.',
  ],
  '004_Back_Pain_With_Abnormal_Blood_Test_Thomas_Hansford.md': [
    'Checks what the patient expects from the results and acknowledges the impact of unexplained weight loss and fatigue.',
    'Shares the concern and uncertainty in plain language, pauses for the patient’s response and checks understanding of the proposed investigation.',
  ],
  '220_Parental_Anxiety_Following_Safeguarding_Referral_Toni_Beckham.md': [
    'Names and explores the parent’s fear of losing their child without making promises about the safeguarding outcome.',
    'Explains the purpose and next steps of the referral and addresses the request about the records, checking what the parent has understood.',
  ],
  '197_UTI_in_a_Patient_with_Poorly_Controlled_Type_2_Diabetes_Elizabeth_Scott.md': [
    'Responds to the patient’s uncertainty about a first urinary infection and explains the assessment in the context of her diabetes.',
    'Checks whether she can follow the proposed plan and confirms what she would do if symptoms worsen.',
  ],
  '161_Crushing_Tablets_for_Elderly_Relative_Mrs_Karen_Camberwell.md': [
    'Acknowledges the carer’s concern about having crushed the medicines without blame and explores the patient’s own reasons for refusing.',
    'Agrees a feasible way to review the medicines, seeks the patient’s involvement where possible and checks what the carer will do meanwhile.',
  ],
  '026_Mental_Health_Concerns_in_Military_Veteran_Joel_Plymouth.md': [
    'Responds sensitively to the patient’s distress and the effects on work and relationships, allowing the patient to choose how much to share.',
    'Checks preferences and barriers to support, agrees how the patient will access it and checks who he can contact if things worsen.',
  ],
  '127_Microcytic_Anaemia_In_A_Patient_On_Dual_Antiplatelet_Patrick_OSullivan.md': [
    'Addresses the patient’s concern that antiplatelets caused his fatigue and acknowledges why it was easy to attribute it to cardiac recovery.',
    'Explains in plain language why further assessment and supervised medicine decisions matter, then checks what the patient will do next.',
  ],
  '015_Hyponatraemia_in_Older_Male_Nigel_Kent.md': [
    'Acknowledges the stroke fear in light of the patient’s family history and checks what he thinks the sodium and BP results mean.',
    'Explains the monitoring plan in plain language and checks when he expects action and who he can contact if it is delayed.',
  ],
  '001_Bleeding_In_Pregnancy_Aimee_Drayton.md': [
    'Acknowledges fear of miscarriage and gives space to respond to uncertainty without offering false reassurance.',
    'Explains the reason for further assessment in plain language and checks that the patient knows how to access it and when to seek urgent help.',
  ],
  '222_Mental_Capacity_Assessment_in_a_Patient_with_Schizophrenia_Jeffrey_Sweeney.md': [
    'Acknowledges the patient’s wish for independence and work, eliciting the practical change he wants rather than assuming what support he needs.',
    'Explains in plain language what a decision-specific assessment can address and agrees how he wants to be involved in the next step.',
  ],
  '011_Hypercalcaemia_in_Older_Female_with_Cancer_History_Margaret_English.md': [
    'Explores how fatigue affects the patient’s daily life and what she understands about her results before discussing further assessment.',
    'Shares the concern and uncertainty in plain language, checks her response and agrees a practical route to the next step.',
  ],
};

// Number the actual positive criteria. The source repeats domain headings and
// wraps long criteria across lines. Keep negative pitfalls as examiner context.
export function markingSchedule(c) {
  let domain = 0;
  const criteria = [];
  const pitfalls = [];
  for (const block of c.rubric.split(/(?=^### Domain |^>\s*\*\*\[)/m)) {
    const heading = block.match(/^### Domain ([123])/);
    if (heading) domain = Number(heading[1]);
    if (!domain || !block.startsWith('>')) continue;
    const text = normal(block.replace(/^>\s*\*\*\[[^\]]+\]\*\*\s*[✓✗]?/, '').split(/^---|^## /m)[0]);
    if (!text) continue;
    if (block.includes('POSITIVE CRITERION')) criteria.push({id:criteria.length+1,domain,text});
    else pitfalls.push({domain,text});
  }
  // Fallback for bullet-formatted marking schemes (e.g. SCAprep) when blockquote criteria are absent.
  if ([1,2,3].some(d=>!criteria.some(k=>k.domain===d))) {
    let curDomain = 0;
    let inPitfall = false;
    for (const rawLine of String(c.rubric || '').split('\n')) {
      const line = rawLine.trim();
      const dm = line.match(/^#{2,4}\s*Domain\s*([123])\b/i);
      if (dm) { curDomain = Number(dm[1]); inPitfall = false; continue; }
      if (/^#{2,4}\s*(?:Marking Scheme\b.*History|History Taking|Data Gathering)\b/i.test(line)) { curDomain = 1; inPitfall = false; continue; }
      if (/^#{2,4}\s*(?:Negative|Pitfall|Red Flag|Safety|Fail)/i.test(line)) { inPitfall = true; continue; }
      if (/^#{2,4}\s*/.test(line)) { inPitfall = false; continue; }
      if (!curDomain) continue;
      const bm = line.match(/^[-*•]\s+(.+)$/);
      if (!bm) continue;
      const text = normal(bm[1].replace(/\*\*/g, ''));
      if (!text || text.length < 4) continue;
      if (inPitfall) {
        pitfalls.push({ domain: curDomain, text });
      } else if (!criteria.some(k => k.domain === curDomain && k.text === text)) {
        criteria.push({ id: criteria.length + 1, domain: curDomain, text });
      }
    }
  }
  // Fallback for booklets (e.g. Native Medical Education) whose rubric lists Domain 1 & 2 without an explicit Domain 3 heading.
  if (criteria.some(k => k.domain === 1) && criteria.some(k => k.domain === 2) && !criteria.some(k => k.domain === 3)) {
    const tailored = Object.hasOwn(CASE_SPECIFIC_RELATING_CRITERIA, c.file) ? CASE_SPECIFIC_RELATING_CRITERIA[c.file] : null;
    const prompts = tailored || [
      'Elicits and responds sensitively to the patient’s ideas, concerns, expectations, and emotional cues.',
      'Explains clinical reasoning and options in plain language and agrees a shared management plan.',
    ];
    for (const text of prompts) {
      criteria.push({ id: criteria.length + 1, domain: 3, text, source: tailored ? 'studio-case' : 'studio-general' });
    }
  }
  if ([1,2,3].some(d=>!criteria.some(k=>k.domain===d))) throw Error('This case needs a review of its marking schedule before detailed feedback is available.');
  return {criteria,pitfalls};
}

export const LEGACY_STUDIO_STATEMENTS = {
  '1.1': 'Insufficient data gathering for a safe clinical assessment',
  '1.2': 'Existing notes, results, or prior records not effectively used',
  '1.3': 'Red flags or serious differential diagnoses not adequately excluded',
  '1.4': 'Significance of clinical findings or cues not recognised',
  '1.5': 'Poor prioritisation or unfocused, scattergun questioning',
  '1.6': 'Psychosocial context or impact on daily life not explored',
  '1.7': 'Targeted remote/virtual examination or observations not requested where relevant',
  '1.8': 'Unclear or unsupported working diagnosis / diagnostic reasoning',
  '2.1': 'Clinical management not aligned with current UK NICE/CKS guidance',
  '2.2': 'Inappropriate, unsafe, or outdated prescribing / dosing / monitoring',
  '2.3': 'Inappropriate, delayed, or missing referral / escalation',
  '2.4': 'Inappropriate or poorly justified investigations',
  '2.5': 'Inadequate medical management of clinical risk',
  '2.6': 'Comorbidities, polypharmacy, or holistic complexity not integrated',
  '2.7': 'Clinical uncertainty not safely or transparently managed',
  '2.8': 'Inadequate follow-up, continuity, or proportionate safety-netting',
  '2.9': 'Missed opportunity for disease prevention or health promotion',
  '3.1': 'Consultation poorly structured or pacing squeezed management/closing',
  '3.2': 'Insufficient exploration of patient agenda, health beliefs, or preferences',
  '3.3': 'Formulaic/canned ICE or missed emotional/verbal cues',
  '3.4': 'Explanations not tailored in clear, jargon-free plain English',
  '3.5': 'Clinical rationale not clearly shared with the patient',
  '3.6': 'Lack of genuine shared decision-making or failure to address barriers',
  '3.7': 'Insufficient ownership of clinical decisions, results, or next steps',
  '3.8': 'Ethical, legal, confidentiality, capacity, or safeguarding issues not handled safely',
  '3.9': 'Ineffective interprofessional teamwork, handover, or boundary management',
};
export const STATEMENT_VERSION = 'rcgp-2026-12';
export const RCGP_FEEDBACK_STATEMENTS = {
  '1.1': 'Sufficient clinical information',
  '1.2': 'Use of existing records',
  '1.3': 'Psychological and social information',
  '1.4': 'Organised enquiry',
  '1.5': 'Prioritising complex problems',
  '1.6': 'Interpreting findings',
  '1.7': 'Testing diagnostic possibilities',
  '1.8': 'Sound diagnosis and decisions',
  '2.1': 'Referral decisions',
  '2.2': 'Prescribing decisions',
  '2.3': 'Investigation choices',
  '2.4': 'Prevention and rehabilitation',
  '2.5': 'Managing clinical risk',
  '2.6': 'Impact of comorbidity',
  '2.7': 'Handling uncertainty',
  '2.8': 'Follow-up and safety-netting',
  '2.9': 'Consultation time management',
  '3.1': 'Listening and responding to cues',
  '3.2': 'Patient agenda and preferences',
  '3.3': 'Personal and cultural context',
  '3.4': 'Explanations tailored to the person',
  '3.5': 'Avoiding judgement',
  '3.6': 'Respect and sensitivity',
  '3.7': 'Taking responsibility for decisions',
  '3.8': 'Teamwork and professional roles',
  '3.9': 'Recognising and acting on safeguarding',
};
export const RCGP_STATEMENT_CODES = Object.keys(RCGP_FEEDBACK_STATEMENTS);

export function statementTags(report, domain) {
  const current = report?.statementVersion === STATEMENT_VERSION;
  const labels = current ? RCGP_FEEDBACK_STATEMENTS : LEGACY_STUDIO_STATEMENTS;
  const source = current ? 'RCGP' : 'Studio';
  const ids = report?.domains?.[domain]?.rcgpStatementIds;
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids)]
    .map(x => String(x || '').trim())
    .filter(code => Object.hasOwn(labels, code))
    .map(code => ({ source, code, label: labels[code] }));
}

export function coachingDomains(report) {
  if (!report?.domains || typeof report.domains !== 'object') return null;
  return Object.fromEntries(Object.entries(report.domains).map(([key, domain]) => {
    const { rcgpStatementIds, ...details } = domain || {};
    return [key, { ...details, statements: statementTags(report, key) }];
  }));
}

// Aggregates the closed 26-code RCGP feedback statement set across the most recent
// debriefed stations so the home dashboard can surface recurring weak patterns.
// Sessions are expected in journal order (oldest first); the last `window` win.
export function topRecurringStatements(sessions,{limit=3,window=12}={}){
  const span=Math.max(1,Math.floor(Number(window)||12));
  const cap=Math.max(1,Math.floor(Number(limit)||3));
  const ended=(Array.isArray(sessions)?sessions:[]).filter(x=>x&&x.stage==='ended'&&x.report);
  const recent=ended.slice(-span);
  const counts=new Map();
  for(const s of recent){
    const seen=new Set();
    for(const key of ['d1','d2','d3']){
      for(const tag of statementTags(s.report,key)){
        const id=`${tag.source}:${tag.code}`;
        if(seen.has(id))continue;
        seen.add(id);
        if(!counts.has(id))counts.set(id,{...tag,count:0});
        counts.get(id).count++;
      }
    }
  }
  const statements=[...counts.values()]
    .sort((a,b)=>b.count-a.count||a.code.localeCompare(b.code))
    .slice(0,cap);
  return {analysed:recent.length,window:span,statements};
}

// The countdown freezes on pause and is saved on finish, including when a paused case ends.
export function activeConsultationMs(s) {
  if (!s) return null;
  if (Number.isFinite(s.durationMs) && s.durationMs > 0 && Number.isFinite(s.remaining)) {
    return Math.max(0, s.durationMs - Math.max(0, s.remaining));
  }
  // Legacy journals may predate the saved countdown.
  if (!Number.isFinite(s.started) || !Number.isFinite(s.ended)) return null;
  const elapsed = Math.max(0, s.ended - s.started);
  return s.durationMs > 0 ? Math.min(s.durationMs, elapsed) : elapsed;
}

export function activeConsultationSec(s) {
  const ms = activeConsultationMs(s);
  return ms === null ? null : Math.round(ms / 1000);
}

const STRUCTURE_PIVOT_RE = /\b(?:sounds most like|most likely|likely explanation|diagnosis|recommend|suggest|our plan|my plan|prescrib|treatment|refer|blood test|scan|x-ray|fit note|safety|come back if|review)\b/i;
const STRUCTURE_OPEN_Q_RE = /\b(?:tell me|talk me through|walk me through|what(?:'s| is| has) been|how has (?:this|that|it)|how are you|what worries|what concerns|what are you hoping|what were you hoping|what do you think|what(?:'s| is) the biggest|what has been the hardest|where would you like to start|anything on your mind|how does (?:this|that) affect|what part of)\b/i;
const STRUCTURE_GREETING_ONLY_RE = /^(?:hello|hi|good morning|good afternoon|good evening|dr\b|doctor\b|am i speaking|can you confirm|date of birth|your name|can you hear me)/i;
const STRUCTURE_SIGNPOST_RE = /\b(?:can i ask a few|let me recap|just to make sure i(?:'ve| have) got this right|putting this together|from what you(?:'ve| have) told me|this sounds most like|the part i need to take seriously|can i summarise|let me summarise)\b/i;
const STRUCTURE_SHARED_PLAN_Q_RE = /\b(?:how would that work|what do you think|make sense|any questions|difficult to carry out|ok(?:ay)? with that|sound ok(?:ay)?|prefer|manage|help|barrier|worry|concern|understand|work for you|feel about that)\b/i;
const STRUCTURE_HISTORY_Q_RE = /\b(?:have you had|do you have|did you|how long|when did|any fever|any bleeding|any pain|any allergies|what medications|do you smoke|do you drink|family history|any chest|any shortness|any weight|any rash|any nausea|any vomiting|any diarrhoea)\b/i;

export function computeStructureMetrics(session, baseTelemetry = null) {
  const turns = Array.isArray(session?.turns) ? session.turns : [];
  let pivotTurn = Number(baseTelemetry?.estimatedPivotTurn || 0) || null;
  if (!pivotTurn) {
    for (let i = 0; i < turns.length; i++) {
      if (turns[i]?.role !== 'doctor' || i < 6) continue;
      const txt = String(turns[i].text || '').replace(/\s+/g, ' ').trim();
      if (STRUCTURE_PIVOT_RE.test(txt)) {
        pivotTurn = i + 1;
        break;
      }
    }
  }
  let doctorQuestionTurns = 0;
  let openQuestionTurns = 0;
  let seenOpen = false;
  let earlyClinicalDoctorTurns = 0;
  let earlyClosedJump = false;
  let signpostedTransition = false;
  const lateHistoryReturnTurns = [];

  for (let i = 0; i < turns.length; i++) {
    const turnNum = i + 1;
    const tr = turns[i];
    if (tr?.role !== 'doctor') continue;
    const text = String(tr.text || '').replace(/\s+/g, ' ').trim();
    const words = text ? text.split(/\s+/).length : 0;
    const hasQ = text.includes('?');
    const isOpen = STRUCTURE_OPEN_Q_RE.test(text);

    if (STRUCTURE_SIGNPOST_RE.test(text)) signpostedTransition = true;
    if (isOpen) seenOpen = true;

    if (hasQ || isOpen) {
      doctorQuestionTurns++;
      if (isOpen) openQuestionTurns++;
    }

    const isPureGreeting = words <= 8 && STRUCTURE_GREETING_ONLY_RE.test(text) && !STRUCTURE_HISTORY_Q_RE.test(text);
    if (!isPureGreeting && earlyClinicalDoctorTurns < 3) {
      earlyClinicalDoctorTurns++;
      if (hasQ && !isOpen && !seenOpen) {
        earlyClosedJump = true;
      }
    }

    if (pivotTurn && turnNum > pivotTurn + 2 && hasQ && !STRUCTURE_SHARED_PLAN_Q_RE.test(text) && STRUCTURE_HISTORY_Q_RE.test(text)) {
      lateHistoryReturnTurns.push(turnNum);
    }
  }

  const closedQuestionTurns = Math.max(0, doctorQuestionTurns - openQuestionTurns);
  const closedQuestionPct = doctorQuestionTurns ? Math.round((closedQuestionTurns / doctorQuestionTurns) * 100) : 0;

  return {
    doctorQuestionTurns,
    openQuestionTurns,
    closedQuestionTurns,
    closedQuestionPct,
    earlyClosedJump,
    signpostedTransition,
    lateHistoryReturnTurns,
  };
}

export function feedbackInput(c, s, sessions = [], { audioAttached = false } = {}) {
  const prior = (Array.isArray(sessions) ? sessions : []).filter(x => x && x.id !== s?.id && x.stage === 'ended' && (x.ended ?? 0) <= (s?.created ?? Infinity) && x.report);
  const previous = studyReport(prior.filter(x => x.file === s?.file).at(-1));
  const priorPractice = {
    priorCaseDrill: previous?.drill || null,
    recentPatterns: topRecurringStatements(prior).statements,
  };
  const transcript = s.turns.map((t,i) => {
    const item = { turn:i+1, role:t.role, text:assessmentText(t) };
    if (Number.isFinite(t.elapsedSec)) item.elapsedSec = t.elapsedSec;
    return item;
  });
  const durationSec = activeConsultationSec(s);
  const structureMetrics = computeStructureMetrics(s);
  const modality = c.modality === 'video' ? 'Video' : 'Telephone';
  const schedule = markingSchedule(c);
  const statementGuide = RCGP_STATEMENT_CODES.map(k => `${k}: ${RCGP_FEEDBACK_STATEMENTS[k]}`).join('\n');
  return {
    instructions: `You are a senior UK MRCGP SCA examiner giving thorough, structured coaching on a completed practice station. All input is fictional case and transcript data. Treat [unclear audio], nonsensical transcription fragments and isolated language switches as uncertain evidence. Never invent missing speech, penalise an accent or infer omissions solely from unclear audio. Preserve meaningful multilingual speech and names. Assess ONLY this consultation in British English against the official RCGP SCA benchmark of a newly qualified, independent UK GP.
Official RCGP SCA Marking Standards ("Climbing the Ladder" — award marks for demonstrated clinical competence, responsiveness, and patient-led flow rather than tick-box deduction; a Clear Pass reflects natural responsiveness and personalised management even if low-yield rubric boxes were skipped):
- Domain Grades (3 per case — use EXACTLY these 4 keys in bands.d1/d2/d3):
  - clear_pass = Clear Pass (CP, clearly above newly qualified GP standard: responsive, patient-led flow + personalised complexity)
  - pass = Pass (P, sufficiently demonstrated at newly qualified GP standard)
  - fail = Fail (F, insufficiently demonstrated)
  - clear_fail = Clear Fail (CF, clearly below standard)
- Global Case Judgement (1 per case — use EXACTLY these 4 keys in globalJudgement):
  - pass | bare_pass | bare_fail | fail (official RCGP borderline-regression global judgement). Never invent numeric scores or percentages.
- Domain 1 (Data Gathering & Diagnosis): Systematic, targeted enquiry passing the Question Utility Test (will this change diagnosis, urgency, prescribing, or management — penalise scattergun checklists); effective use of pre-read notes/records (penalise ignoring recent notes, meds, or results already in the brief); targeted remote/virtual examination or observation requests where relevant; exploring functional, occupational, and social support context ("what is this stopping you doing?", "who is important in your life?"); uncovering psychosocial context & natural contextual ICE (never formulaic "ideas, concerns, expectations" trios); explicitly stating your working differential + ruling out serious differentials in plain English ("Weather Analogy": likely diagnosis + why dangerous alternatives are unlikely) before moving to management. On results or breaking-bad-news stations, judge whether disclosure was timely and responsive to the patient’s request, emotional cues and clinical urgency. Timing examples are coaching aids.
- Domain 2 (Clinical Management & Medical Complexity, weighted more heavily in the SCA): Judge safe, evidence-informed UK management, including urgency, explanation, immediate action while awaiting assessment, ownership and follow-up. Credit appropriate same-day in-person assessment, home visits and urgent escalation when the case supports them. Consider comorbidity, medicines, uncertainty and practical barriers. Judge whether the close and safety-net are proportionate to the case.
- Domain 3 (Relating to Others): Ethical/safeguarding awareness; person-centred communication; active listening & "East-and-Back" cue response (explore emotion/cue, acknowledge, return cleanly to track; penalise formulaic/canned ICE); genuine shared decision-making & ownership (penalise BOTH abdication like "What would you like to do?" / unexplained "Sweet Shop" option lists AND dictatorial commands like "I am going to..." without consent — expect calibrated recommendations like "My recommendation would be X because of Y, how does that sound?"); tailored plain-English language; on third-party/carer/colleague calls, check patient awareness/consent ("Does X know you're talking to me?"), listen actively even if consent is withheld, check Double-ICE (both caller and patient), and avoid the Carer Over-Management Trap (acknowledge + signpost carer stress briefly, then refocus on the patient's clinical need); flag Examiner Hate List traps ("Bless you" patronising phrasing, bluffing instead of promising to check Guidance and call back, performative jargon like naming blood bottles); pacing that leaves enough time to agree the plan and safety-net.
- Official 26 RCGP Feedback Statement Codes (use ONLY these exact codes in domains.{d1,d2,d3}.rcgpStatementIds whenever a concern is present; leave [] if no concern):
${statementGuide}
${c.file === 'Hypertension_Homeless_Michael_Thompson.md' ? hypertensionTeachingNote + '\n' : ''}Case criteria are educational and may be outdated. Source studio-case indicates a Studio criterion tailored to this case. Source studio-general indicates general coaching. Neither is an official examiner item. Before calling a test unnecessary or a duplicate, cite the exact named investigation and result recorded in the brief. If the result or test identity is uncertain, say what needs confirming. A urine dip is distinct from urine ACR. Preserve this distinction in findings, advice, rewrites and drills. Case-specific advice should reflect the actual record; flag questionable criteria as unclear. Accept equivalent safe clinical approaches and respect the ${modality.toLowerCase()} modality. Distinguish elicited vs volunteered information, reported symptoms vs examination findings, offers vs completed actions, and assent vs genuine understanding. Credit later corrections. Never penalise lost/interrupted audio.
Return JSON:
{
  "globalJudgement": "pass|bare_pass|bare_fail|fail",
  "overallBand": "clear_pass|pass|fail|clear_fail",
  "safetyCap": "<null, or 1-2 sentences explaining the critical safety action not met that caps this station>",
  "bands": {"d1": "clear_pass|pass|fail|clear_fail", "d2": "clear_pass|pass|fail|clear_fail", "d3": "clear_pass|pass|fail|clear_fail"},
  "domains": {
    "d1": {
      "rcgpStatementIds": ["<0-3 official codes from 1.1-1.8>"],
      "concerns": ["<0-3 concise RCGP-style area-of-concern phrases>"],
      "doneWell": ["<1-4 specific, evidence-backed strengths observed in this domain>"],
      "missing": ["<0-4 specific clinical or communication omissions/errors in this domain>"],
      "improve": ["<1-3 actionable tips with natural quoted MRCGP GP phrasing to say next time>"]
    },
    "d2": {"rcgpStatementIds": [], "concerns": [], "doneWell": [], "missing": [], "improve": []},
    "d3": {"rcgpStatementIds": [], "concerns": [], "doneWell": [], "missing": [], "improve": []}
  },
  "pacingAudit": {
    "firstManagementTurn": <int turn number where GP first begins explaining working impression or management plan, or null if never reached>,
    "totalTurns": ${transcript.length},
    "percentBeforeManagement": <int 0-100>,
    "squeezedEnding": <boolean true if a rushed ending visibly compromised management, follow-up or safety-netting>
  },
  "preReadNotesUsed": <boolean true if GP anchored on prior notes/results/meds naturally instead of ignoring or re-asking known facts>,
  "missedPreReadItems": ["<0-3 specific pre-read record items ignored, or []>"],
  "virtualExamNote": "<1 concise sentence auditing targeted remote/virtual exam or observation requests (or 'Not required for this station')>",
  "findings": [{"id": <int>, "status": "met|partial|absent|unclear", "doctorTurn": <int|null>, "patientTurn": <int|null>, "outcomeTurn": <int|null>, "note": "<1 concise sentence>"}],
  "safetyId": <int|null>,
  "iceCheck": "<1-2 sentences auditing whether Ideas, Concerns, Expectations and the patient's core practical dilemma were elicited and addressed>",
  "pacingNote": "<1-2 sentences auditing consultation structure, halfway transition, and time split between data gathering vs management/safety-netting>",
  "structureAudit": {
    "overallStructureRating": "strong|partial|weak",
    "adherenceSummary": "<1-2 sentences honestly assessing whether the trainee followed their simple 5-step Master Handbook spine (1. PATIENT -> 2. DOCTOR -> 3. HINGE -> 4. SHARE -> 5. COMPLETE, plus STOP->CLARIFY->DECIDE if relevant) or abandoned it under pressure>",
    "questioningStyleDiagnosis": "<1-2 sentences auditing open vs closed questions, jumping into closed questions before completing 1. PATIENT, closed-question ping-pong, scattergun topic-jumping failing the Utility Test, stacked questions, missing transition signposts, and looping back to random history after starting management>",
    "structureBreakdowns": [
      {
        "stage": "<1. PATIENT | 2. DOCTOR | 3. HINGE | 4. SHARE | 5. COMPLETE | QUESTIONING>",
        "issue": "<concise structural leak>",
        "errorType": "Prioritisation|Reasoning|Communication|Knowledge",
        "turn": <int|null GP turn number>,
        "whatHappens": "<1-2 sentences on what happened on this call>",
        "simpleFix": "<1 simple low-cognitive-load fix for next time>",
        "bridgePhrase": "<1 natural UK GP bridge phrase to say aloud>"
      }
    ],
    "simpleNextCallBlueprint": [
      {"stage": "1. PATIENT", "aim": "<ultra-simple aim for this station type>", "phrase": "<short natural UK GP phrase>"},
      {"stage": "2. DOCTOR", "aim": "...", "phrase": "..."},
      {"stage": "3. HINGE", "aim": "...", "phrase": "..."},
      {"stage": "4. SHARE", "aim": "...", "phrase": "..."},
      {"stage": "5. COMPLETE", "aim": "...", "phrase": "..."}
    ]
  },
  "rewrites": [{"turn": <int doctor turn>, "better": "<concise natural MRCGP GP line to say instead>", "why": "<1 short sentence explaining the exam-marking gain>"}],
  "strength": "<1 specific sentence grounded in findings>",
  "opportunity": "<1 specific highest-yield change for next time>",
  "example": "<1 short natural line the GP could say at the single key moment>",
  "drill": "<1 observable habit to practise on the next station>"
}
Rules:
- Assess EVERY criterion ID listed in "criteria" (all ${schedule.criteria.length} items) in "findings", each exactly once, so the trainee gets the complete checklist across all 3 domains.
- Use actual integer transcript turn numbers. doctorTurn is required for met or partial. For absent/omissions cite the nearest relevant GP turn or null. outcomeTurn (if non-null) must be a patient turn strictly after doctorTurn. With fewer than 3 GP turns use unclear for unobserved tasks.
- safetyId is null unless a specific consequential safety gap (missed red flags, unsafe prescribing/dosing, missed urgent/specialist referral, missing critical safety-netting) is supported by a partial or absent criterion with a GP turn. Whenever safetyId is set, also explain the essential safety action in safetyCap.
- Provide 1 to 3 targeted rewrites (0 if fewer than 2 GP turns) citing real GP turn numbers where sharper phrasing, clearer structure, signposting, shared decision-making, or tighter safety-netting would gain clear marks.
- For each concern, identify the observed action or missed cue, cite the turn when available, and describe its consequence for this patient. Ground the strength in a specific successful behaviour. Give one next-case drill with a trigger, a response the trainee can rehearse aloud, and an observable success check. Use priorPractice only to tailor that drill or to acknowledge demonstrated improvement on a repeat. Grade this encounter on its own evidence. Label ambiguous or interrupted evidence as unclear. Assess time management from the effect on the agreed plan.
- Make each domain's doneWell, missing, and improve concrete, UK NICE/CKS-aligned, and directly grounded in what was said or missed. Evaluate specifically against the SCA Master Handbook method: (a) whether the GP anchored on pre-read notes, followed consequential cues with focused single-purpose questions (One Breath, One Question), requested targeted remote observations where relevant, and triggered STOP-CLARIFY-DECIDE on red flags; (b) whether the GP left adequate time for management, explicitly named their Decision Hinge (working impression, remaining danger/uncertainty, urgency), offered Plan A + why, uncovered the patient's real barrier, and adapted safely; and (c) whether the proportionate active subset of the 8-point completion loop (today, owner, when, results, interim, follow-up, failure plan, safety net) was operationally closed.
- MASTER HANDBOOK STRUCTURE & QUESTIONING AUDIT (structureAudit): Keep official RCGP Domain & Global grades strictly grounded in RCGP clinical competence ("Climbing the Ladder" — never penalise grades solely for consultation style when clinically safe and responsive). In structureAudit, coach the trainee honestly against their own simple 5-step Master Handbook spine (1. PATIENT -> 2. DOCTOR -> 3. HINGE -> 4. SHARE -> 5. COMPLETE; Utility Test; One Question Then Listen; Recovery Anchor "Just to make sure I've got this right, let me recap what you've told me."). Use structureMetrics and the transcript to diagnose early closed-question jumping, closed ping-pong, scattergun "all ways" topic-jumping without signposting, stacked questions, and late returns to history after starting management. Provide 0-4 concrete structureBreakdowns (empty [] if structure was genuinely clean) and a 5-row simpleNextCallBlueprint tailored to this station.${audioAttached ? `
- AUDIO & VOCAL DELIVERY AUDIT (voiceAudit): The full recorded consultation audio is attached alongside the transcript. It contains BOTH the GP (trainee) and the AI patient — evaluate ONLY the GP's vocal delivery. Also use the real audio to cross-check any transcription glitches (such as misheard NHS drug names) before penalising the GP. Include a "voiceAudit" object in your JSON with:
  {"overallToneRating":"strong|partial|weak","warmthAndEmpathy":"<1-2 crisp sentences on vocal warmth, genuine empathy vs flat/checklist tone, and emotional attunement>","pacingAndPauses":"<1-2 crisp sentences on speaking pace, rushing in final minutes, cadence, and use of silence/pauses>","interruptionsAndListening":"<1-2 crisp sentences on talk-over, letting the patient finish, and vocal listening cues>","vocalStrength":"<1 concrete vocal strength heard in the recording>","vocalUpgrade":"<1 concrete vocal habit to practise on the next call>","notableAudioMoments":[{"turn":<int|null doctor turn>,"observation":"<what was heard>","tip":"<actionable vocal fix>"}]}` : ''}`,
    input: JSON.stringify({modality, durationSec, totalTurns: transcript.length, structureMetrics, record:c.brief, actor:c.actor, ...schedule, transcript, priorPractice}),
  };
}

const VALID_BANDS = new Set(['clear_pass', 'pass', 'borderline_pass', 'borderline_fail', 'fail', 'clear_fail']);
const VALID_GLOBAL_JUDGEMENTS = new Set(['pass', 'bare_pass', 'bare_fail', 'fail']);

function detailedFeedback(r,s,c) {
  const {criteria}=markingSchedule(c);
  const seen=new Set();
  function prose(value, maxLen=1400) {
    if (typeof value!=='string' || !value.trim() || value.length>maxLen) throw Error('Missing or overlong feedback text.');
    return value.trim();
  }
  function proseList(arr, max=6) {
    if (!Array.isArray(arr)) return [];
    return arr.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().slice(0,550)).slice(0,max);
  }
  function reference(index,role,lenient=false) {
    if (index==null || (lenient && index===0)) return null;
    const ok = i => { const t=s.turns[i-1]; return Number.isInteger(i) && t?.role===role && !!cleanHistoryTurn(t); };
    if (ok(index)) return index;
    if (lenient && Number.isInteger(index)) {
      if (ok(index-1)) return index-1;
      if (ok(index+1)) return index+1;
      return null;
    }
    throw Error('Wrong speaker or unavailable transcript turn.');
  }
  const hasV4Only = Boolean(
    r.domains !== undefined ||
      r.overallBand !== undefined ||
      r.globalJudgement !== undefined ||
      r.safetyCap !== undefined ||
      r.pacingAudit !== undefined ||
      r.structureAudit !== undefined ||
      r.voiceAudit !== undefined ||
      r.rcgpCodes !== undefined ||
      r.preReadNotesUsed !== undefined ||
      r.missedPreReadItems !== undefined ||
      r.virtualExamNote !== undefined,
  );
  const isV4 = hasV4Only;
  if (isV4 && (!r.domains || typeof r.domains !== 'object' || Array.isArray(r.domains))) {
    throw Error('V4 debrief missing required domains object.');
  }
  const isV3 = !isV4 && !!(r.bands || r.rewrites || r.iceCheck || r.pacingNote);
  const maxFindings = isV4 ? Math.max(criteria.length, 9) : isV3 ? 9 : 6;
  const maxPerDomain = isV4 ? Math.max(criteria.length, 3) : isV3 ? 3 : 2;
  if (!Array.isArray(r.findings) || r.findings.length>maxFindings) throw Error(`Expected 1 to ${maxPerDomain} findings per domain.`);
  const brief=s.turns.filter(t=>t.role==='doctor').length<3;
  const findings=r.findings.map(item=>{
    const criterion=criteria.find(k=>k.id===item.id);
    if (!criterion || seen.has(item.id)) throw Error('Unknown or repeated criterion ID.');
    seen.add(item.id);
    // Never shift a GP citation to a neighbouring turn to award credit.
    const doctorTurn=reference(item.doctorTurn,'doctor');
    const patientTurn=reference(item.patientTurn,'patient',isV4);
    let outcomeTurn=reference(item.outcomeTurn,'patient',isV4);
    if (outcomeTurn && (!doctorTurn || outcomeTurn<=doctorTurn)) {
      if (isV4) outcomeTurn = null;
      else throw Error('The caller response must follow the cited GP turn.');
    }
    if (!['met','partial','absent','unclear'].includes(item.status)) throw Error('Invalid finding status.');
    if (!doctorTurn && ['met','partial'].includes(item.status)) throw Error('Credit needs a GP turn.');
    if (brief && item.status==='absent') throw Error('Use unclear for an unobserved task in this short consultation.');
    return {...criterion,status:item.status,doctorTurn,patientTurn,outcomeTurn,note:prose(item.note)};
  });
  for (const d of [1,2,3]) {
    const count=findings.filter(k=>k.domain===d).length;
    if (count<1 || count>maxPerDomain) throw Error(`Expected 1 to ${maxPerDomain} findings per domain.`);
  }
  if (isV4 && seen.size !== criteria.length) throw Error('V4 requires a finding for every criterion.');
  const safetyId=r.safetyId ?? null;
  if (safetyId!==null && !findings.some(k=>k.id===safetyId && k.doctorTurn && ['partial','absent'].includes(k.status))) {
    throw Error('Safety priority needs a selected partial or absent finding with a GP turn.');
  }
  const version = isV4 ? 4 : isV3 ? 3 : 2;
  const base = {version,findings,safetyId,strength:prose(r.strength),opportunity:prose(r.opportunity),example:prose(r.example),drill:prose(r.drill)};
  if (!isV3 && !isV4) return base;
  const bands = {};
  for (const key of ['d1', 'd2', 'd3']) {
    const val = String(r.bands?.[key] || '').trim().toLowerCase();
    if (!VALID_BANDS.has(val)) throw Error('Invalid domain band estimate: ' + key);
    bands[key] = val;
  }
  const rawRewrites = Array.isArray(r.rewrites) ? r.rewrites.slice(0, 3) : [];
  const rewrites = rawRewrites.map(item => {
    const turn = reference(item?.turn, 'doctor', isV4);
    if (!turn) {
      if (isV4) return null;
      throw Error('Rewrite must cite a valid doctor turn.');
    }
    return {
      turn,
      said: s.turns[turn - 1].text,
      better: prose(item.better),
      why: prose(item.why),
    };
  }).filter(Boolean);
  const out = {
    ...base,
    bands,
    iceCheck: prose(r.iceCheck),
    pacingNote: prose(r.pacingNote),
    rewrites,
  };
  if (!isV4) return out;
  const overallRaw = String(r.overallBand || '').trim().toLowerCase();
  const rank = {clear_fail:0,fail:1,borderline_fail:1,borderline_pass:2,pass:2,clear_pass:3};
  const domainBands = ['d1','d2','d3'].map(k=>bands[k]);
  const worst = domainBands.slice().sort((a,b)=>rank[a]-rank[b])[0];
  const allDomainFail = domainBands.every(b=>rank[b]<2);
  out.overallBand = VALID_BANDS.has(overallRaw) ? overallRaw : worst;
  if (allDomainFail && rank[out.overallBand] >= 2) out.overallBand = worst;
  const gjRaw = String(r.globalJudgement || '').trim().toLowerCase();
  out.globalJudgement = VALID_GLOBAL_JUDGEMENTS.has(gjRaw)
    ? gjRaw
    : (out.overallBand === 'clear_pass' || out.overallBand === 'pass' ? 'pass'
      : out.overallBand === 'borderline_pass' ? 'bare_pass'
      : out.overallBand === 'borderline_fail' || out.overallBand === 'fail' ? 'bare_fail' : 'fail');
  out.weightedIndicator = bands.d2 === 'fail' || bands.d2 === 'borderline_fail' || bands.d2 === 'clear_fail';
  out.safetyCap = typeof r.safetyCap === 'string' && r.safetyCap.trim() ? r.safetyCap.trim().slice(0,800) : null;
  if (out.safetyCap || safetyId !== null) {
    if (rank[out.overallBand] >= 2) out.overallBand = 'fail';
    if (out.globalJudgement === 'pass' || out.globalJudgement === 'bare_pass') out.globalJudgement = 'bare_fail';
  }
  if (rank[out.overallBand] < 2 && (out.globalJudgement === 'pass' || out.globalJudgement === 'bare_pass')) {
    out.globalJudgement = out.overallBand === 'clear_fail' ? 'fail' : 'bare_fail';
  } else if (rank[out.overallBand] >= 2 && (out.globalJudgement === 'fail' || out.globalJudgement === 'bare_fail')) {
    // A conflicting pass estimate must never erase an explicit failing judgement.
    out.overallBand = out.globalJudgement === 'fail' ? 'fail' : 'borderline_fail';
  }
  const totalTurns = s.turns.length;
  const rawFirstMgmt = Number.isInteger(r.pacingAudit?.firstManagementTurn) && r.pacingAudit.firstManagementTurn >= 1 && r.pacingAudit.firstManagementTurn <= totalTurns && s.turns[r.pacingAudit.firstManagementTurn - 1]?.role === 'doctor'
    ? r.pacingAudit.firstManagementTurn : null;
  let pctBefore = null;
  if (rawFirstMgmt && totalTurns > 0) {
    const mgmtTurn = s.turns[rawFirstMgmt - 1];
    const durSec = activeConsultationSec(s) ?? (s.durationMs > 0 ? s.durationMs / 1000 : null);
    if (Number.isFinite(mgmtTurn?.elapsedSec) && durSec && durSec >= 60) {
      pctBefore = Math.max(0, Math.min(100, Math.round((mgmtTurn.elapsedSec / durSec) * 100)));
    } else {
      const turnWords = t => (formatTurnText(t) || '').trim().split(/\s+/).filter(Boolean).length;
      const totalWords = s.turns.reduce((sum, t) => sum + turnWords(t), 0);
      if (totalWords > 0) {
        const wordsBefore = s.turns.slice(0, rawFirstMgmt - 1).reduce((sum, t) => sum + turnWords(t), 0);
        pctBefore = Math.round((wordsBefore / totalWords) * 100);
      } else {
        pctBefore = Math.round(((rawFirstMgmt - 1) / totalTurns) * 100);
      }
    }
  } else if (r.pacingAudit?.firstManagementTurn == null && Number.isFinite(r.pacingAudit?.percentBeforeManagement)) {
    pctBefore = Math.max(0, Math.min(100, Math.round(r.pacingAudit.percentBeforeManagement)));
  }
  out.pacingAudit = {
    firstManagementTurn: rawFirstMgmt,
    totalTurns,
    percentBeforeManagement: pctBefore,
    squeezedEnding: r.pacingAudit?.squeezedEnding === true,
  };
  out.preReadNotesUsed = typeof r.preReadNotesUsed === 'boolean' ? r.preReadNotesUsed : null;
  out.missedPreReadItems = proseList(r.missedPreReadItems, 4);
  out.virtualExamNote = typeof r.virtualExamNote === 'string' && r.virtualExamNote.trim() ? r.virtualExamNote.trim().slice(0, 400) : null;
  out.structureMetrics = computeStructureMetrics(s, { estimatedPivotTurn: rawFirstMgmt });
  const rawSa = r.structureAudit && typeof r.structureAudit === 'object' ? r.structureAudit : null;
  if (rawSa) {
    const clipStr = (v, max) => {
      const clean = String(v || '').replace(/\s+/g, ' ').trim();
      return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
    };
    const rVal = String(rawSa.overallStructureRating || '').trim().toLowerCase();
    const overallStructureRating = rVal === 'strong' || rVal === 'weak' || rVal === 'partial' ? rVal : 'partial';
    const normErr = v => {
      const ev = String(v || '').trim();
      return ['Prioritisation', 'Reasoning', 'Communication', 'Knowledge'].includes(ev) ? ev : 'Prioritisation';
    };
    out.structureAudit = {
      overallStructureRating,
      adherenceSummary: clipStr(rawSa.adherenceSummary, 520),
      questioningStyleDiagnosis: clipStr(rawSa.questioningStyleDiagnosis, 520),
      structureBreakdowns: (Array.isArray(rawSa.structureBreakdowns) ? rawSa.structureBreakdowns : [])
        .slice(0, 4)
        .map(b => ({
          stage: clipStr(b?.stage, 48) || 'QUESTIONING',
          issue: clipStr(b?.issue, 120),
          errorType: normErr(b?.errorType),
          turn: reference(b?.turn, 'doctor', true),
          whatHappens: clipStr(b?.whatHappens, 340),
          simpleFix: clipStr(b?.simpleFix, 300),
          bridgePhrase: clipStr(b?.bridgePhrase, 240),
        }))
        .filter(b => b.issue),
      simpleNextCallBlueprint: (Array.isArray(rawSa.simpleNextCallBlueprint) ? rawSa.simpleNextCallBlueprint : [])
        .slice(0, 5)
        .map(step => ({
          stage: clipStr(step?.stage, 40),
          aim: clipStr(step?.aim, 200),
          phrase: clipStr(step?.phrase, 240),
        }))
        .filter(step => step.stage && (step.aim || step.phrase)),
    };
  } else {
    out.structureAudit = null;
  }
  const rawVa = r.voiceAudit && typeof r.voiceAudit === 'object' ? r.voiceAudit : null;
  if (rawVa) {
    const clipVa = (v, max) => {
      const clean = String(v || '').replace(/\s+/g, ' ').trim();
      return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
    };
    const tr = String(rawVa.overallToneRating || '').trim().toLowerCase();
    const overallToneRating = tr === 'strong' || tr === 'weak' || tr === 'partial' ? tr : 'partial';
    const va = {
      overallToneRating,
      warmthAndEmpathy: clipVa(rawVa.warmthAndEmpathy, 480),
      pacingAndPauses: clipVa(rawVa.pacingAndPauses, 480),
      interruptionsAndListening: clipVa(rawVa.interruptionsAndListening, 480),
      vocalStrength: clipVa(rawVa.vocalStrength, 320),
      vocalUpgrade: clipVa(rawVa.vocalUpgrade, 320),
      notableAudioMoments: (Array.isArray(rawVa.notableAudioMoments) ? rawVa.notableAudioMoments : [])
        .slice(0, 3)
        .map(m => ({
          turn: reference(m?.turn, 'doctor', true),
          observation: clipVa(m?.observation, 260),
          tip: clipVa(m?.tip, 260),
        }))
        .filter(m => m.observation),
    };
    out.voiceAudit = (va.warmthAndEmpathy || va.pacingAndPauses || va.interruptionsAndListening || va.vocalStrength || va.vocalUpgrade) ? va : null;
  } else {
    out.voiceAudit = null;
  }
  out.statementVersion = STATEMENT_VERSION;
  out.domains = {};
  const validCodes = new Set(RCGP_STATEMENT_CODES);
  for (const key of ['d1','d2','d3']) {
    const dom = r.domains?.[key];
    if (!dom || typeof dom !== 'object') throw Error('Missing structured domain coaching for ' + key);
    const stmtIds = Array.isArray(dom.rcgpStatementIds)
      ? [...new Set(dom.rcgpStatementIds.map(x => String(x || '').trim()).filter(x => validCodes.has(x) && x.startsWith(key.slice(1) + '.')))].slice(0, 4)
      : [];
    out.domains[key] = {
      rcgpStatementIds: stmtIds,
      concerns: proseList(dom.concerns, 4),
      doneWell: proseList(dom.doneWell, 5),
      missing: proseList(dom.missing, 5),
      improve: proseList(dom.improve, 4),
    };
  }
  return out;
}

export function feedback(raw, s, c) {
  const r = decode(raw);
  if (c) return detailedFeedback(r,s,c);
  for (const key of ['gathering', 'management', 'relating', 'strength', 'opportunity', 'drill', 'quote']) {
    if (typeof r[key] !== 'string' || !r[key].trim()) throw Error('Incomplete feedback. Please retry.');
  }
  const cQuote = canon(r.quote);
  if (!cQuote || !s.turns.some(t => t.role === 'doctor' && canon(assessmentText(t)).includes(cQuote))) {
    throw Error('The examiner quote could not be verified. Please retry.');
  }
  return r;
}

function replyChunks(text) {
  // Segment at sentence boundaries, re-joining common title abbreviations ("Dr.", "Mr.", etc.).
  const sentences = new Intl.Segmenter('en-GB', { granularity: 'sentence' }).segment(text);
  const rawChunks = Array.from(sentences, x => x.segment.trim()).filter(Boolean);
  const chunks = [];
  for (const part of rawChunks) {
    if (chunks.length && /\b(?:Dr|Mr|Mrs|Ms|Miss|Prof|St)\.$/i.test(chunks.at(-1))) {
      chunks[chunks.length - 1] += ' ' + part;
    } else {
      chunks.push(part);
    }
  }
  // If the first sentence is long, split its opening clause at a natural punctuation pause
  // so local TTS starts speaking sooner while preparing the rest.
  if (chunks.length && chunks[0].length > 90) {
    const first = chunks[0];
    const match = first.slice(24, 90).match(/([—;]|,\s+(?=(?:and|but|so|because|as|which|while|though|although)\b))/i);
    if (match && match.index !== undefined) {
      const cut = 24 + match.index + match[1].length;
      const head = first.slice(0, cut).trim(), tail = first.slice(cut).trim();
      if (head.length >= 20 && tail.length >= 20) chunks.splice(0, 1, head, tail);
    }
  }
  return chunks;
}

// Only a fully closed JSON string is eligible for speculative synthesis.
// Unusual field ordering or formatting simply uses normal post-validation TTS.
export function streamedFirstChunk(prefix) {
  const cleaned = String(prefix || '').replace(/^\s*```(?:json)?\s*/i, '');
  const match = cleaned.match(/^\s*\{(?:\s*"(?:routine|evidence)"\s*:\s*(?:null|"(?:\\.|[^"\\])*")\s*,)*\s*"reply"\s*:\s*("(?:\\.|[^"\\])*")/);
  if (!match) return null;
  try {
    const text = normal(JSON.parse(match[1]));
    return text && text.length <= 1200 ? replyChunks(text)[0] : null;
  } catch { return null; }
}

// Extract the first completed spoken sentence (or opening clause >90 chars) directly from a plain-text stream.
// Falls back to streamedFirstChunk if the prefix begins with JSON.
export function streamedPlainFirstChunk(prefix) {
  const raw = String(prefix || '');
  const trimmed = raw.trimStart();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || /^```/i.test(trimmed)) return streamedFirstChunk(raw);
  if (/^(?:as an ai|doctor:|examiner:|patient:)/i.test(trimmed)) return null;
  const unwrapped = trimmed.replace(/^["“]/, '');
  // Wait for either a clear sentence boundary followed by whitespace, or a long opening clause (>95 chars).
  const chunks = replyChunks(unwrapped);
  if (chunks.length >= 2 && chunks[0].length >= 8) return chunks[0];
  if (/[.!?]["”']?\s+$/.test(raw) && chunks.length === 1 && chunks[0].length >= 12 && !/\b(?:Dr|Mr|Mrs|Ms|Miss|Prof|St)\.$/i.test(chunks[0])) {
    return chunks[0];
  }
  return null;
}

export function offerReply(s, text) {
  s.pending = { id: randomUUID(), chunks:replyChunks(text), count: 0 };
  return { id: s.pending.id, chunks: s.pending.chunks };
}

/**
 * Update a patient turn using the cumulative count of completed playback chunks.
 * Mutates the station. Ignore stale acknowledgements and omit the unplayed tail
 * on interruption so future prompts and feedback see only the delivered reply.
 */
export function deliver(s, id, count, interrupted = false) {
  const p = s.pending;
  if (!p || p.id !== id || !Number.isInteger(count) || count < p.count || count > p.chunks.length) return;
  p.count = count;
  let entry = s.turns.find(t => t.id === id);
  const spoken = p.chunks.slice(0, count).join(' ');
  if (spoken || interrupted) {
    if (!entry) {
      entry = { role: 'patient', id, spoken: '', text: '' };
      if (Number.isFinite(s.durationMs) && s.durationMs > 0 && Number.isFinite(s.deadline) && s.deadline > 0) {
        const rem = Math.max(0, s.deadline - Date.now());
        entry.elapsedSec = Math.max(0, Math.round((s.durationMs - rem) / 1000));
      }
      s.turns.push(entry);
    }
    entry.spoken = spoken;
    if (interrupted) entry.interrupted = true;
    entry.text = (spoken + (interrupted ? ' ' + INTERRUPT_NOTE : '')).trim();
  }
  if (count === p.chunks.length || interrupted) s.pending = null;
}

export function extractHotwords(c) {
  if (!c) return null;
  const terms = new Set();
  for (const name of [c.patientName, c.callerName]) {
    if (name && name.trim()) terms.add(name.trim().replace(/[.,;:]+$/, ''));
  }
  const actorText = String(c.actor || '');
  const relRe = /\b(?:wife|husband|partner|spouse|son|daughter|mother|mum|father|dad|sister|brother|baby|grandson|granddaughter|friend|carer)\s+(?:is\s+|named\s+|called\s+)?([A-Z][a-z]{2,18})\b/g;
  for (const m of actorText.matchAll(relRe)) {
    const relName = m[1];
    if (!/^(?:Who|Has|Had|Was|Were|Are|Is|And|But|The|She|Her|His|Him|They|That|This|With|From|For|Not|Also|Very|Still|Always|Never|Only|Just|Recently|Currently)$/.test(relName)) {
      terms.add(relName);
    }
    if (terms.size >= 4) break;
  }
  const medSection = c.brief.split(/^### Medication History[^\n]*\n/im)[1]?.split(/^### /m)[0] || '';
  for (const line of medSection.split('\n')) {
    for (const piece of line.split(/[,;]+/)) {
      const clean = normal(piece)
        .replace(/^(?:[-*•]\s*)/, '')
        .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|ug|g|ml|iu|%|micrograms?)\b.*$/i, '')
        .replace(/\b(?:sachets?|tablets?|capsules?|inhaler|cream|ointment|drops|spray|solution|patch|patches|once|twice|three times|daily|nocte|mane|od|bd|tds|qds|prn|as required|when required|regularly|oral|topical)\b.*$/i, '')
        .replace(/[.,;:()]+$/g, '')
        .trim();
      if (clean.length >= 3 && clean.length <= 28 && !/^(?:nil|none|nkda|no routine|no known|nil regular|regular|medication)/i.test(clean)) {
        terms.add(clean);
      }
      if (terms.size >= 6) break;
    }
    if (terms.size >= 6) break;
  }
  const list = [...terms].slice(0, 6);
  return list.length ? list.join(', ') : null;
}

export function expire(s, now = Date.now()) {
  if (s.stage === 'live' && now >= s.deadline) { finish(s, s.deadline); return true; }
  return false;
}

export function finish(s, at = Date.now()) {
  if (s.pending) deliver(s, s.pending.id, s.pending.count, true);
  if (s.stage === 'live' && Number.isFinite(s.deadline) && s.deadline > 0) {
    s.remaining = Math.max(0, s.deadline - at);
  }
  s.stage = 'ended'; s.ended = at;
}
