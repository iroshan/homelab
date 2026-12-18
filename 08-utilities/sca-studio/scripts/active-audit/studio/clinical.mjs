import index from './clinical-index.json' with {type:'json'};
import {createHash} from 'node:crypto';
export const revision='2026-12-13.1';
const nice=n=>'https://www.nice.org.uk/guidance/'+n+'/chapter/recommendations';
const ptsd=nice('ng116');
const changes={
  1:[nice('ng245'),{
    89:'Assess acute severity and arrange prompt in-person assessment. Treat immediately if acutely unwell or highly symptomatic. Regular night waking here favours low-dose MART with a suitable ICS/formoterol inhaler for maintenance and relief if asthma treatment is needed. For less symptomatic new asthma at 12 or over, offer as-needed low-dose ICS/formoterol (AIR). Avoid a routine separate blue reliever and brown preventer start. Check technique, agree a written action plan, urgent precautions and follow-up.',
    108:'- **Objective testing:** In adults with a suggestive history start with blood eosinophils or FeNO. If inconclusive, arrange bronchodilator reversibility with spirometry, or twice-daily peak flow for two weeks if delayed. Test before treatment when safe. Arrange later confirmation if immediate treatment is needed.'
  },'Your cough wakes you most nights. If we start asthma treatment, I would suggest one combination inhaler to take regularly and also when symptoms flare. Can we go through how to use it together?'],
  127:['https://www.medicines.org.uk/emc/product/1327/smpc',{
    78:'Reconcile actual and prescribed steroid doses, check control, adherence, triggers and technique. If uncontrolled on low-dose ICS plus SABA, consider low-dose MART with an age-appropriate ICS/formoterol device licensed for MART at 16. Verify strength and device.',
    80:'Discuss safe exercise and individualised pre-exercise use in line with the selected product instructions. Explain maximum daily use and when to seek urgent help.',
    102:'- **MART:** Select a suitable licensed ICS/formoterol combination for this adolescent. Not every combination inhaler is suitable for relief.',
    103:'- **Exercise:** Agree a written action plan, demonstrate technique and review response.'
  },'Could you show me how you take your inhalers? I want to check what you actually take before we talk about using one inhaler for regular treatment and relief.'],
  10:['https://www.gov.uk/adhd-and-driving',{
    86:'Discuss safe storage, pregnancy planning and driving. In Great Britain notify DVLA if ADHD or its medication affects safe driving. Diagnosis or prescription alone does not require notification. Do not drive while impaired.',
    98:'Omits driving safety assessment or gives blanket DVLA notification advice regardless of functional impact.'
  },'Have your symptoms or medicine ever made it difficult to drive safely?'],
  61:[nice('ng136'),{
    97:'Confirm hypertension appropriately, assess urgency and target organ damage, and agree feasible monitoring. Choose treatment using age, family origin, comorbidities and preferences. If considering an ACE inhibitor or ARB, ensure renal function and electrolytes can be monitored at baseline and after starting.',
    103:'Starts treatment requiring blood tests without a workable monitoring plan. Housing status alone does not exclude an ACE inhibitor or ARB.',
    122:'- **Practical support:** Explore outreach or flexible appointments for blood pressure and blood tests. Agree how results and follow-up will reach the patient.'
  },'Where would be easiest for you to get your blood pressure checked and have any blood tests you need?'],
  734:['https://www.cambridge-ivf.nhs.uk/services/fertility-assessment-packages/post-vasectomy-semen-analysis/',{
    79:'Explain local semen testing instructions. The first sample is generally after at least 12 weeks and 20 ejaculations. Further tests depend on findings and the local protocol.',
    80:'Continue effective contraception until the service confirms clearance.',
    100:'- **Aftercare:** Wait for formal clearance. Time alone cannot confirm success.'
  },'Please keep using contraception until the clinic confirms you can stop. They will explain how and when to give the sample.'],
  21:['https://sps.nhs.uk/monitorings/lithium-monitoring/',{
    49:'| Lithium Level | 1.3 mmol/L | Check individual target and sample timing |',
    109:'Suspect lithium toxicity from symptoms even at apparently normal levels. Withhold lithium, arrange emergency hospital assessment and safe transfer now, no driving. Seek urgent specialist advice and obtain urgent lithium and U&Es without delaying transfer.'
  },'Please do not take any more lithium until the hospital team reviews you. I am worried about toxicity and we need to arrange emergency assessment now.'],
  34:[nice('ng115'),{
    63:'- If the doctor explains why assessment is urgent, express your worry about admission but be open to a safe plan. Do not prompt for named treatments.',
    75:'Assess severity immediately. Severe functional deterioration, orthopnoea and systemic symptoms warrant urgent in-person assessment with observations and oxygen saturation. Consider hospital assessment, heart failure, pneumonia and sepsis. Arrange emergency help for severe distress or instability.',
    76:'Consider oral steroids for significant functional deterioration from a COPD exacerbation and antibiotics given increased purulent sputum, after assessing severity, contraindications and prior treatment. Do not delay escalation.',
    80:'Explore reluctance to attend hospital and agree a safe disposition based on severity and support, without assuming home care is safe.',
    81:'Explain the assessment and potential treatments in plain language.',
    85:'Delays urgent assessment despite major functional decline.',
    86:'Assumes a telephone prescription alone is safe without assessing severity.',
    87:'Omits emergency safety advice or practical transfer arrangements.',
    94:'- **Antibiotics:** Consider sputum changes, illness severity, previous exacerbations, cultures and resistance when deciding.'
  },'You are struggling even to get to the kitchen. I am worried about how much your breathing has changed. We need to assess you urgently in person.'],
  44:['https://www.gov.uk/drug-safety-update/febuxostat-adenuric-stop-treatment-if-signs-or-symptoms-of-serious-hypersensitivity',{
    95:'Stop allopurinol immediately and urgently assess the rash for systemic or mucosal involvement. Record suspected allergy. Revisit urate lowering after recovery with individual risk assessment and specialist advice as appropriate. Febuxostat also carries a serious hypersensitivity risk.'
  },'Stop the allopurinol now. We need to assess this rash urgently before discussing another medicine.'],
  64:['https://www.ukkidney.org/sites/renal.org/files/UKKA%20guideline_SGLT2i%20in%20adults%20with%20kidney%20disease%20v1%2018.10.21.pdf',{
    115:'Treat the infection and assess systemic illness, hydration and glucose now. Agree timely diabetes review. Avoid starting an SGLT2 inhibitor during acute systemic illness or dehydration. Uncomplicated cystitis alone is not an absolute contraindication.',
    116:'If considering SGLT2 treatment, check renal function, discuss genital infections, ketoacidosis symptoms, urgent help and sick-day guidance.',
    126:'Fails to address acute deterioration or to explain sick-day precautions when recommending an SGLT2 inhibitor.',
    137:'- **Diabetes review:** Individualise intensification after assessing the acute illness, kidney function, comorbidities and existing treatment.'
  },'Let us treat the infection and check how unwell you are today. We should also agree when to review your sugars and medicines.'],
  65:['https://www.gmc-uk.org/professional-standards/the-professional-standards/good-practice-in-prescribing-and-managing-medicines-and-devices/shared-care',{
    76:'Check remaining antiretroviral supply and arrange continuity with the HIV team before it runs out. Only accept prescribing with appropriate competence, information, agreement and local arrangements.',
    82:'Agree who will contact the HIV team, when to confirm supply and how to follow up confidentiality arrangements.',
    92:'Allows a treatment gap or assumes prescribing responsibility without safe arrangements. Declining shared care safely is acceptable.'
  },'How many doses do you have left? Let us agree how we will contact your specialist team so you do not run out.'],
  67:['https://www.gov.uk/post-traumatic-stress-disorder-and-driving',{
    76:'Explain suspected PTSD and assess driving safety, flashbacks, sleep and alcohol. Advise no driving while impaired. For diagnosed PTSD affecting safe driving explain DVLA notification in Great Britain. Check licence class and agree work alternatives.'
  },'How do the flashbacks affect you on the road? Please do not drive while you cannot do so safely. Let us talk about alternatives at work.'],
  75:[ptsd,{
    80:'Explore immediate risk, alcohol and insomnia. Offer trauma-focused care and practical sleep support. Do not require a hypnotic for credit or use one as routine PTSD treatment.',
    102:'- **Sleep:** Address trauma, safety and substance use. Discuss trauma-focused CBT and specialist veteran support. Assess severe insomnia separately.'
  },'Could we talk about what happens at night and what would help you feel safe while we arrange trauma-focused support?'],
  81:['https://www.nice.org.uk/guidance/ng12/chapter/recommendations-organised-by-site-of-cancer',{
    105:'Arrange prompt in-person abdominal and pelvic assessment with consent and primary care CA125. Ascites or a suspicious pelvic or abdominal mass warrants a suspected cancer referral without waiting for tests. At age 56, CA125 of 31 IU/ml or more warrants urgent direct-access abdominal and pelvic ultrasound.',
    120:'Fails to investigate persistent symptoms or to ensure results are tracked across the move.',
    128:'- **Pathway:** Refer via the suspected cancer pathway if ultrasound suggests ovarian cancer. If below threshold or imaging is normal, investigate other causes and review persistent or worsening symptoms.'
  },'With symptoms lasting this long, I would like to examine you and arrange a blood test. Let us agree who will follow the results up while you move.'],
  87:['https://www.gov.uk/government/publications/mandatory-reporting-of-female-genital-mutilation-procedural-information',{
    12:'**Gender:** Female',
    96:'In England and Wales distinguish prospective risk from the personal police reporting duty when an under-18 discloses FGM directly or physical signs are observed in professional practice. Assess imminent travel and safety, urgently involve safeguarding and children’s social care, and contact police immediately for imminent danger.',
    114:'Confuses future risk with the mandatory reporting duty or delays urgent child protection action.',
    125:'- **Safeguarding:** Act urgently on risk even when the specific mandatory reporting duty does not apply.'
  },'Thank you for telling me. Is your daughter safe now and when might she travel? I need to involve the safeguarding team today to help protect her.']
};
export function correction(file){return changes[index[file]?.[0]];}
/** Whether this filename carries a reviewed clinical change, and whether the
 * current source bytes still match the registered hash for that change. */
export function protection(file,source){
  const change=correction(file);
  if(!change)return {protected:false,hashMatches:false};
  const registered=index[file]?.[3];
  const hashMatches=Boolean(registered)&&createHash('sha256').update(String(source||'')).digest('hex')===registered;
  return {protected:true,hashMatches};
}
/** Every filename with a reviewed correction, including files outside the
 * active-case queue (for example shared or custom material). */
export function protectedFiles(){
  return Object.keys(index).filter(file=>Boolean(correction(file)));
}
export function updateSource(source,file){
  const change=correction(file);
  if(!change || createHash('sha256').update(source).digest('hex')!==index[file][3])return source;
  const lines=source.split(/\r?\n/);
  for(const [i,s] of Object.entries(change[1])){
    const prefix=lines[i].match(/^> \*\*\[.*?\]\*\* [✓✗] /)?.[0]||'';
    lines[i]=prefix+s;
  }
  return lines.join('\n');
}
export function reviewedCrib(file,cs){
  const change=correction(file);
  if(!change)return cs;
  const [n]=index[file];
  const keep={127:[0,1,4],10:[0,1,2,3,4],61:[0,3,4],734:[0,1,2,3],1:[],21:[3,4,5],34:[4],44:[2,3],64:[0,4,5],65:[0],67:[1,2,3],75:[0,1,3,4,5],81:[3],87:[0,1,2,4]}[n];
  const notes=Object.values(change[1]).filter(s=>!/^([|*]|- If|Fails|Allows|Omits|Delays|Assumes|Confuses)/.test(s));
  return {...cs,niceManagement:[...notes,...keep.map(i=>cs.niceManagement?.[i]).filter(Boolean)],
    modelPhrasing:{...cs.modelPhrasing,sharedPlan:change[2]},pitfalls:(cs.pitfalls||[]).filter(p=>!/12 and 16|SABA|35 IU|shared care|hypnotic|SGLT2|home management/i.test(p))};
}
export function cribNotice(file,applied){
  if(!index[file])return '';
  if(applied)return 'Targeted update · 13 Dec 2026. Older feedback may differ from this guidance.';
  return 'Guidance review pending. Check clinical advice against current UK guidance.';
}
export function audioNotice(meta){
  const row=index[meta.caseFile];
  if(!row)return '';
  if(correction(meta.caseFile)){
    if(meta.audioGuidance===revision)return '';
    return row[0]===1?'Asthma guidance changed. Regular night waking favours low-dose MART if treatment is needed. Check the updated crib before relying on this recording.':'This recording predates a clinical update. Check the revised station guidance.';
  }
  return 'Guidance review pending. Check clinical advice before relying on this recording.';
}
export function reviewLog(){
  return Object.entries(index).map(([file,[id,status,rank]])=>{
    const c=changes[id];
    return {file,id,status,rank,source:c?.[0],change:c?Object.values(c[1]).find(s=>/^[A-Z]/.test(s)):null};
  }).sort((a,b)=>Number(!!b.rank)-Number(!!a.rank)||a.id-b.id);
}
