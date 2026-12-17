// Unified February 2027 MRCGP SCA Master Top 100 Practice Plan
// Combines RCGP 2024-25 evidence-weighted weekly pacing & verified 9-video/3-audio mock
// with the 10 highest-yield safety, prescribing, and medico-legal stations.

export const STUDY_PLAN_WEEKS = [
  { id: 'w1', label: 'Week 1 · 8–13 Dec (#1–12)', short: 'W1', focus: 'Safe management & uncovering the agenda' },
  { id: 'w2', label: 'Week 2 · 14–20 Dec (#13–26)', short: 'W2', focus: 'Prescribing, referrals & red-flag escalation' },
  { id: 'w3', label: 'Week 3 · 21–27 Dec (#27–36)', short: 'W3', focus: 'Results, patient concerns & clear handovers' },
  { id: 'w4', label: 'Week 4 · 28 Dec–3 Jan (#37–48)', short: 'W4', focus: 'Proxy calls, red flags, CSE & drug safety' },
  { id: 'w5', label: 'Week 5 · 4–10 Jan (#49–62)', short: 'W5', focus: 'Photos, referrals, eating/cardiac/safeguarding risks' },
  { id: 'w6', label: 'Week 6 · 11–17 Jan (#63–76)', short: 'W6', focus: 'Timed blocks, DVLA, psychiatry & complex care' },
  { id: 'w7', label: 'Week 7 · 18–24 Jan (#77–88)', short: 'W7', focus: 'First-pass completion, lipids, alcohol & ethics' },
  { id: 'ext1', label: 'Next Best · Tier 1–2 (#101–118)', short: 'NB1', focus: 'High-risk prescribing, emergencies & high-friction dilemmas' },
  { id: 'ext2', label: 'Next Best · Tier 3–4 (#119–145)', short: 'NB2', focus: 'Complex multimorbidity, paediatrics, colleagues & safeguarding' },
  { id: 'ext3', label: '2025–2026 Guideline Addendum (#146–157)', short: 'ADD', focus: 'Dedicated 2025–2026 NICE, MHRA, CoSRH & BASHH updates' },
  { id: 'mock', label: 'Reserved Mock · 30–31 Jan (#89–100)', short: 'MOCK', focus: 'Cold 12-station rehearsal (9 Video + 3 Audio · all 12 CEGs)' },
];

const WEEK_BY_ID = new Map(STUDY_PLAN_WEEKS.map(w => [w.id, w]));

// Mock sitting order: 92 -> 89 -> 99 -> 91 -> 93 -> 96 | 10-min break | 90 -> 94 -> 98 -> 97 -> 95 -> 100
const MOCK_ORDER = new Map([
  [92, 1], [89, 2], [99, 3], [91, 4], [93, 5], [96, 6],
  [90, 7], [94, 8], [98, 9], [97, 10], [95, 11], [100, 12],
]);

// [rank, weekId, ceg, matchFile, focus]
const RAW_ENTRIES = [
  // Week 1 · 8–13 Dec (Cases 1–12)
  [1, 'w1', 10, 'Diabetes_review_following_blood_tests_Martin_Ellis.md', 'Reconcile what the patient actually takes, then agree a tolerable regimen using current NICE NG28.'],
  [2, 'w1', 5, 'Urgent_appointment_requesting_to_speak_to_a_doctor_urgently_Colin_Harper.md', 'Ask directly about immediate suicide safety and agree who will act now, including if disengaged.'],
  [3, 'w1', 6, 'Indigestion_since_this_morning_wants_something_stronger_Steve_Tanner.md', 'Recognise time-critical ACS on the phone and own the immediate 999 emergency handover.'],
  [4, 'w1', 3, 'AF_Anticoagulation_Janice_Roberts.md', 'Explain stroke and bleeding risk in plain language and negotiate an informed DOAC decision.'],
  [5, 'w1', 7, 'Tom_has_requested_a_telephone_call_about_a_mark_on_his_babys_arm_Oliver_Bennett.md', 'Establish the account calmly and explain the mandatory same-day paediatric safeguarding pathway.'],
  [6, 'w1', 12, '025_Duty_of_Candour_Amanda_Coleman_caller.md', 'Check patient safety, support the colleague, and agree who discloses, documents, and logs SEA.'],
  [7, 'w1', 1, 'Michelle_has_requested_a_same_day_telephone_call_about_her_son_wetting_the_bed_Jayden_Okafor.md', 'Follow the parent’s cues to spot new T1DM and arrange same-day paediatric assessment.'],
  [8, 'w1', 9, 'Booked_a_routine_appointment_reception_note_says_a_small_personal_matter_not_urgent_Carol_Hutchinson.md', 'Create a safe space to uncover postmenopausal bleeding, explain 2WW referral and follow-up.'],
  [9, 'w1', 12, 'Booked_to_discuss_taking_over_her_ADHD_medication_prescriptions_Leah_Kowalski.md', 'Decline voluntary private shared care empathetically and agree safe prescribing continuity.'],
  [10, 'w1', 3, '006_Insulin_Management_in_Type_2_Diabetes_Amir_Khan.md', 'Elicit HGV driver’s priorities and align NG28 options, glucose monitoring, and Group 2 DVLA rules.'],
  [11, 'w1', 3, 'Asthma_New_Jake_Halliwell.md', 'Explain objective asthma testing and agree an AIR/MART plan aligned with BTS/NICE/SIGN NG245.'],
  [12, 'w1', 7, 'Telephone_consultation_concerned_about_husband_s_behaviour_Lakshmi_Reddy.md', 'Check privacy and immediate safety first, then follow domestic abuse cues with a practical safety plan.'],

  // Week 2 · 14–20 Dec (Cases 13–26)
  [13, 'w2', 2, 'HRT_Bleeding_Jennifer_Alderson.md', 'Confirm HRT regimen, timing, and risk factors to stratify unscheduled bleeding per NICE NG23.'],
  [14, 'w2', 4, 'Recurrent_falls_at_home_3_in_6_months_most_recent_yesterday_Edna_Whitfield.md', 'Integrate syncope vs mechanical causes, culprit meds, bone health, and a workable falls plan.'],
  [15, 'w2', 1, 'MMRV_hesitancy_Matei_Ionescu.md', 'Explore vaccine concern non-judgementally, check birth cohort for UKHSA MMRV schedule, agree next steps.'],
  [16, 'w2', 7, '016_Rectal_Bleeding_in_Adult_with_Learning_Disability_Philip_Gorman.md', 'Check decision-specific capacity & LPA authority; use non-invasive FIT and Best Interests approach.'],
  [17, 'w2', 5, 'Low_mood_3_months_postnatal_health_visitor_referral_Aiyana_Rodgers.md', 'Assess maternal and infant safety, practical support, and treatment tailored to postnatal life.'],
  [18, 'w2', 10, 'Contraception_GLP_1_Amelia_Khan.md', 'Apply MHRA GLP-1/tirzepatide contraception rules (4-week barrier/switch & conception washout).'],
  [19, 'w2', 11, 'Chest_X_ray_result_Lorraine_Pike.md', 'Give a warning shot for suspicious CXR, allow silence, and own the urgent CT / 2WW lung pathway.'],
  [20, 'w2', 8, 'Diabetes_Insulin_and_Ramadan_Nisar_Ahmed.md', 'Respect fasting autonomy, stratify hypo/DKA risk, adjust insulin, and agree clear rules to break fast.'],
  [21, 'w2', 10, '093_Unwell_Patient_On_Lithium_Karen_Miller.md', 'Spot lithium toxicity triggers (dehydration/NSAIDs/ACEi) and arrange urgent levels/same-day escalation.'],
  [22, 'w2', 3, 'NHS_Health_Check_follow_up_elevated_blood_pressure_Mr_Marcus_Edwards.md', 'Explain ABPM/HBPM confirmation, overall cardiovascular risk, and shared treatment choice.'],
  [23, 'w2', 6, 'Cauda_Equina_Syndrome_Jessica_Selby.md', 'Complete systematic cauda equina red-flag screen and arrange immediate same-day emergency transfer.'],
  [24, 'w2', 10, 'Methotrexate_monitoring_bloods_flagged_raised_ALT_Margaret_Ellison.md', 'Hold methotrexate safely, check interacting drugs/alcohol, and liaise with rheumatology.'],
  [25, 'w2', 9, 'Red_eye_with_pain_and_photophobia_Sarah_Whitfield.md', 'Use history + clinical photo to spot sight-threatening red eye and arrange same-day ophthalmology.'],
  [26, 'w2', 8, '019_Type_2_Diabetes_in_a_Gypsy_Traveller_Shawn_OLeary.md', 'Adapt NG28 plan, monitoring, and GP2GP continuity around travelling lifestyle and access barriers.'],

  // Week 3 · 21–27 Dec (Cases 27–36)
  [27, 'w3', 11, 'It_says_I_have_chronic_kidney_disease_nobody_ever_told_me_Gerald_Foss.md', 'Validate NHS App shock, demystify CKD/eGFR trend in plain English, and agree renal/CVD protection.'],
  [28, 'w3', 5, 'Concerned_mother_son_becoming_isolated_and_hearing_voices_Adam_Khan.md', 'Clarify emerging psychosis risks, who can be assessed safely, and early intervention referral.'],
  [29, 'w3', 12, 'Disagreeing_with_Paramedic_PE_Elena_Morrison.md', 'Firmly but collegially override paramedic non-conveyance for suspected PE with clear handover.'],
  [30, 'w3', 11, '190_Abnormal_Thyroid_function_in_Patient_Taking_Carbimazole_Ann_Green.md', 'Screen for agranulocytosis (sore throat/fever -> urgent FBC & stop) alongside TFT dose plan.'],
  [31, 'w3', 9, 'Episode_of_blood_in_urine_5_days_ago_now_resolved_nearly_didn_t_come_Alan_Bridges.md', 'Overcome minimisation of resolved painless visible haematuria and arrange urgent 2WW urology.'],
  [32, 'w3', 10, 'Requesting_weight_loss_injections_GLP_1_Gemma_Royle.md', 'Separate clinical indication from NHSE TA1026 funded eligibility and negotiate a realistic plan.'],
  [33, 'w3', 10, 'Statin_discussion_after_NHS_health_check_QRISK3_14_Raymond_Okafor.md', 'Explain QRISK in natural frequencies, elicit preferences, and agree review and side-effect advice.'],
  [34, 'w3', 6, 'Urgent_same_day_appointment_worsening_breathlessness_over_4_days_Derek_Hargreaves.md', 'Assess COPD exacerbation severity and differentials; decide community rescue vs hospital escalation.'],
  [35, 'w3', 4, '254_Choking_in_a_Patient_with_Motor_Neurone_Disease_David_Church.md', 'Assess bulbar aspiration risk, address practical barriers, and coordinate SALT/MDT/palliative care.'],
  [36, 'w3', 12, '066_Request_to_Amend_Medical_Records_Raj_Patel.md', 'Distinguish factual correction vs clinical opinion (cannot delete — offer addendum & GDPR process).'],

  // Week 4 · 28 Dec–3 Jan (Cases 37–48)
  [37, 'w4', 4, 'Proxy_call_about_anticipatory_medicines_Margaret_Holt.md', 'Explain NICE NG31 anticipatory meds clearly: who administers what, contacts, and escalation triggers.'],
  [38, 'w4', 1, 'Rash_and_reduced_oral_intake_phone_consultation_with_mother_Leo_Baxter.md', 'Use NICE traffic-light assessment + photo by phone; exclude meningococcal/dehydration red flags.'],
  [39, 'w4', 2, 'Menopause_HRT_Contraception_Estelle_Morton.md', 'Separate HRT symptom control from contraception (e.g., 52mg LNG-IUS + oestrogen) per NICE/CoSRH.'],
  [40, 'w4', 7, 'STI_14_year_old_Penelope_Cruze.md', 'Mandatory under-16 CSE screen (age gap/grooming/coercion), Fraser guidelines, GUM & safeguarding.'],
  [41, 'w4', 5, '010_Depression_And_Firearms_Barry_Martins.md', 'Explore depression relapse, immediate risk, 6-month remission rule, and firearms licensing duty.'],
  [42, 'w4', 6, 'PMR_Flare_GCA_Brenda_Callaghan.md', 'Differentiate PMR flare from sight-threatening GCA on audio; immediate high-dose steroids & referral.'],
  [43, 'w4', 11, 'Hyperkalaemia_Peter_Walters.md', 'Stratify cardiac risk (immediate A&E vs pseudohyperkalaemia repeat) and review culprit medicines.'],
  [44, 'w4', 10, '244_Suspected_Drug_Reaction_in_a_Patient_with_Gout_Richard_Brentwood.md', 'Spot allopurinol SCARs/DRESS/SJS red flags with skin photo -> stop immediately & urgent assessment.'],
  [45, 'w4', 2, 'Contraception_Emergency_Quick_Start_Fiona_Bruce.md', 'Select Cu-IUD vs oral emergency contraception and give exact Quick Start bridging rules without BNF.'],
  [46, 'w4', 4, 'Anticholinergic_Burden_Geri_Ackermann.md', 'Recognise anticholinergic-driven confusion/falls and agree staged deprescribing with clear review.'],
  [47, 'w4', 8, 'Medication_request_Mia_Callaghan.md', 'Communicate respectfully about self-sourced gender-affirming hormones; harm reduction & specialist support.'],
  [48, 'w4', 10, 'Fluoroquinolones_Suicide_Risk_James_Morgan.md', 'Recognise MHRA psychiatric/suicidal adverse effects of fluoroquinolones + urgent suicide risk screen.'],

  // Week 5 · 4–10 Jan (Cases 49–62)
  [49, 'w5', 9, 'Wife_concerned_about_a_changing_mole_photo_sent_via_Accurx_Graham_Moffat.md', 'Combine Accurx photo + history for melanoma risk, arrange 2WW skin referral, engage reluctant patient.'],
  [50, 'w5', 1, '198_Unvaccinated_Child_with_Suspected_Whooping_Cough_David_Webster.md', 'Check apnoea/cyanosis red flags, macrolide window (<21d), UKHSA notification, exclusion & vaccines.'],
  [51, 'w5', 2, 'Telephone_appointment_to_discuss_a_swab_result_Sophie_Bennett.md', 'Explain positive chlamydia swab clearly; agree treatment, partner notification, and re-testing.'],
  [52, 'w5', 2, 'Newly_discovered_breast_lump_while_on_HRT_Claire_Mitchell.md', 'Assess new breast lump urgently (2WW), address HRT concerns safely, and confirm follow-up ownership.'],
  [53, 'w5', 4, '049_Accidental_Overdose_in_Patient_with_Memory_Concerns_Fred_Callaway.md', 'Triage immediate toxicity risk and build safe dosing support (dosette/pharmacy/carer + cognitive work-up).'],
  [54, 'w5', 5, 'Early_opioid_request_Daniel_Mercer.md', 'Explore pain, dependence, and withdrawal non-judgementally while holding firm safe prescribing limits.'],
  [55, 'w5', 11, '004_Back_Pain_With_Abnormal_Blood_Test_Thomas_Hansford.md', 'Recognise suspected myeloma (night back pain + pancytopenia/high PV) -> SPEP, BJP, PPI & CES safety net.'],
  [56, 'w5', 4, 'Waterworks_finally_getting_it_seen_to_Sylvia_Trent.md', 'Differentiate stress vs urge incontinence, exclude red flags, and agree practical first-line measures.'],
  [57, 'w5', 9, 'Aortic_Stenosis_New_John_Greenwood.md', 'Recognise exertional syncope red flag -> urgent cardiology/echo + stop strenuous exertion & driving.'],
  [58, 'w5', 7, 'Epilepsy_medicine_ran_out_Samira_Haddad.md', 'Verify exact antiepileptic regimen and remove practical barriers to immediate medication continuity.'],
  [59, 'w5', 5, 'Anorexia_Nervosa_Ellie_Ribbing.md', 'Assess weight trajectory and cardiovascular/electrolyte red flags; non-judgemental urgent specialist referral.'],
  [60, 'w5', 1, 'Mum_concerned_about_worsening_eczema_photo_sent_via_Accurx_Lily_Chen.md', 'Use Accurx photo to exclude eczema herpeticum/infection; give exact emollient, steroid & FTU plan.'],
  [61, 'w5', 8, 'Hypertension_Homeless_Michael_Thompson.md', 'Design realistic BP monitoring, prescribing, and follow-up around homelessness and access barriers.'],
  [62, 'w5', 7, '220_Parental_Anxiety_Following_Safeguarding_Referral_Toni_Beckham.md', 'De-escalate distress, explain statutory child-centred duty transparently, and rebuild trust.'],

  // Week 6 · 11–17 Jan (Cases 63–76)
  [63, 'w6', 5, 'Post_Partum_Psychosis_Angela_Joshua.md', 'Recognise acute postpartum confusion/delusions via proxy -> immediate crisis/perinatal psychiatry & baby safety.'],
  [64, 'w6', 11, '197_UTI_in_a_Patient_with_Poorly_Controlled_Type_2_Diabetes_Elizabeth_Scott.md', 'Combine symptoms, culture, and renal function for safe antibiotic choice and diabetes follow-up.'],
  [65, 'w6', 12, 'HIV_Confidentiality_Patrick_Malone.md', 'Navigate GMC confidentiality when an identifiable sexual partner is at serious risk; support voluntary disclosure.'],
  [66, 'w6', 4, '161_Crushing_Tablets_for_Elderly_Relative_Mrs_Karen_Camberwell.md', 'Spot MR/enteric-coated crushing hazard; arrange dysphagia assessment and pharmacist formulation review.'],
  [67, 'w6', 5, 'Stress_can_t_sleep_fit_note_review_Jason_Cartwright.md', 'Follow trauma/mental-health cues behind a fit-note request, assess risk, and agree holistic support.'],
  [68, 'w6', 2, 'Waterworks_trouble_and_I_want_that_prostate_blood_test_my_mate_had_Terry_Mullins.md', 'Screen LUTS/red flags and deliver balanced PSA shared decision-making (false results, biopsy, exclusions).'],
  [69, 'w6', 8, 'Seeking_CT_Scan_as_Health_Check_Jure_Novak.md', 'Validate request, uncover health anxiety/expectations, and explain radiation/incidentaloma harms clearly.'],
  [70, 'w6', 4, 'Dementia_Lewy_Body_Glenis_Steed.md', 'Recognise visual hallucinations + parkinsonism -> avoid antipsychotics (neuroleptic sensitivity) & refer.'],
  [71, 'w6', 6, 'Sickle_cell_pain_Adeola_Okafor.md', 'Validate pain experience without bias, exclude acute chest/sepsis red flags, and coordinate urgent analgesia.'],
  [72, 'w6', 12, 'Dementia_Driving_Concern_Margaret_Smith.md', 'Handle high-friction DVLA driving dilemma, notification duty, and confidentiality breach threshold.'],
  [73, 'w6', 7, 'Prison_release_Piotr_Kowalski.md', 'Verify OST/opioid prescribing safely on prison release; address overdose risk, naloxone & continuity.'],
  [74, 'w6', 9, 'First_Seizure_Cillian_Murphy.md', 'Focused first-seizure history, urgent neurology referral, mandatory DVLA driving ban & water safety.'],
  [75, 'w6', 5, '026_Mental_Health_Concerns_in_Military_Veteran_Joel_Plymouth.md', 'Screen PTSD, firearms, and risk; offer veterans priority pathway (Combat Stress) & safe sleep boundaries.'],
  [76, 'w6', 1, 'Post_A_E_follow_up_anaphylaxis_to_peanuts_mum_Lisa_Morgan_accompanying_Sophie_Morgan.md', 'Turn A&E discharge into a usable adrenaline auto-injector & school/family emergency action plan.'],

  // Week 7 · 18–24 Jan (Cases 77–88)
  [77, 'w7', 10, 'Lipid_Management_Secondary_Prevention_Jeremy_Hunt.md', 'Apply secondary CVD lipid targets (LDL <=2.0 / non-HDL <=2.6) and negotiate statin side effects without BNF.'],
  [78, 'w7', 1, 'Sudden_testicular_pain_Jack_Marshall.md', 'Triage acute testicular torsion over the phone while respecting adolescent privacy -> immediate A&E.'],
  [79, 'w7', 5, 'Alcohol_Misuse_Withdrawal_Olivia_Parker.md', 'Never advise abrupt unsupervised alcohol cessation (seizures/DTs); thiamine & specialist detox referral.'],
  [80, 'w7', 11, '127_Microcytic_Anaemia_In_A_Patient_On_Dual_Antiplatelet_Patrick_OSullivan.md', 'Investigate GI bleed urgently without blindly stopping DAPT (stent thrombosis -> cardiology + PPI).'],
  [81, 'w7', 2, 'Suspected_Ovarian_Cancer_Claire_Hibbald.md', 'Avoid IBS misdiagnosis in persistent bloating/early satiety -> CA125 + pelvic USS & clear communication.'],
  [82, 'w7', 12, 'Assisted_Dying_Request_Bret_Gumming.md', 'Explain current UK law (Suicide Act 1961) neutrally; explore suffering, depression, coercion & palliative options.'],
  [83, 'w7', 5, 'Can_t_sleep_need_something_to_help_Dominic_Reeve.md', 'Explore insomnia drivers, decline routine hypnotics safely, and agree CBT-I / structured review.'],
  [84, 'w7', 11, '015_Hyponatraemia_in_Older_Male_Nigel_Kent.md', 'Recognise thiazide-induced hyponatraemia (avoid restarting bendroflumethiazide), switch safely & own repeats.'],
  [85, 'w7', 3, 'Chronic_Plaque_Psoriasis_with_Possible_Psoriatic_Arthritis_Jake_Thornton.md', 'Check topical adherence, screen psoriatic arthritis (PEST/joint cues) & cardiovascular/mood impact.'],
  [86, 'w7', 6, 'Addison_s_Disease_Crisis_Andrea_Adamson.md', 'Recognise adrenal crisis on phone, reinforce steroid sick-day rules, emergency hydrocortisone / 999.'],
  [87, 'w7', 7, 'Concerns_about_daughter_being_taken_abroad_Mariam_Al_Hashimi.md', 'Clarify travel timeline & FGM/forced-marriage safeguarding risk; act calmly with statutory reporting.'],
  [88, 'w7', 8, 'Palliative_Care_Islam_Ahmed_Khan.md', 'Explore faith and family preferences sensitively at end of life and build a respectful shared care plan.'],

  // Reserved Cold Mock · 30–31 Jan (Cases 89–100 · Exact 12-CEG, 9 Video + 3 Audio [#91, #94, #100])
  [89, 'mock', 1, 'Faltering_Growth_Coeliac_Mia_Patel.md', 'MOCK #2 (Video · CEG1): Centile crossing + coeliac work-up — keep gluten in diet until confirmed.'],
  [90, 'mock', 2, '001_Bleeding_In_Pregnancy_Aimee_Drayton.md', 'MOCK #7 (Video · CEG2): Early pregnancy bleeding, exclude ectopic red flags, EPAU referral & grief care.'],
  [91, 'mock', 3, 'Heart_Failure_Deterioration_Margaret_Smith.md', 'MOCK #4 (Audio · CEG3): Decompensated HF admission threshold vs community diuretics, U&Es & daily weights.'],
  [92, 'mock', 4, 'EOL_Care_End_Stage_COPD_Trevor_Bickerstaff.md', 'MOCK #1 (Video · CEG4): Advance care planning, ReSPECT, preferred place of care & palliative cues.'],
  [93, 'mock', 5, 'Booked_review_after_starting_sertraline_for_depression_Jamie_Foster.md', 'MOCK #5 (Video · CEG5): Early SSRI review — spot hypomania/suicide cues and make an urgent safety plan.'],
  [94, 'mock', 6, 'Postpartum_calf_pain_and_breathlessness_Aisha_Khan.md', 'MOCK #8 (Audio · CEG6): High-risk postpartum VTE/PE audio triage -> immediate same-day hospital transfer.'],
  [95, 'mock', 7, '222_Mental_Capacity_Assessment_in_a_Patient_with_Schizophrenia_Jeffrey_Sweeney.md', 'MOCK #11 (Video · CEG7): Decision-specific MCA 2005 2-stage functional assessment & values-led care.'],
  [96, 'mock', 8, 'Hypertension_in_Pregnancy_Traveller_Community_Vadoma_Gray.md', 'MOCK #6 (Video · CEG8): Pre-eclampsia red flags -> same-day maternity triage with culturally respectful care.'],
  [97, 'mock', 9, 'Brother_died_from_HCM_Daniel_Okoro.md', 'MOCK #10 (Video · CEG9): Focused inherited cardiac family history, red-flag syncope screen & ICC referral.'],
  [98, 'mock', 10, 'Heavy_Periods_Epilepsy_Katie_Gleeson.md', 'MOCK #9 (Video · CEG10): AED interactions with hormonal HMB/contraception + MHRA pregnancy prevention rules.'],
  [99, 'mock', 11, '011_Hypercalcaemia_in_Older_Female_with_Cancer_History_Margaret_English.md', 'MOCK #3 (Video · CEG11): Mild hypercalcaemia + breast Ca history -> 2WW clinic, PTH/Vit D & stop Vit D.'],
  [100, 'mock', 12, 'Son_calling_to_discuss_mother_s_care_urgently_Mrs_Ruth_Morrison.md', 'MOCK #12 (Audio · CEG12): Angry paramedic son challenging DNACPR — de-escalate & explain care still offered.'],

  // Next Best · Tier 1–2 (Cases 101–118 · 18 new cases from Gemini Research Top 100)
  [101, 'ext1', 6, 'Acute_MI_1_Jack_Dawson.md', 'Immediate 999 ambulance transfer, acute ACS ownership, calm exploration if patient minimises or refuses admission.'],
  [102, 'ext1', 3, 'Colorectal_Cancer_Suspected_Jenna_Jenkins.md', 'NICE NG12 (Apr 2026): Symptomatic FIT >=10 ug/g -> urgent suspected cancer referral; explicit safety-netting if FIT <10.'],
  [103, 'ext1', 10, 'Chronic_Migraine_Leanne_Rhymes.md', 'MHRA Jun 2024 Topiramate PPP: Contraindicated in pregnancy & childbearing potential unless PPP met; safe preventive options.'],
  [104, 'ext1', 6, 'Type_I_Diabetes_DKA_Joss_Stone.md', 'Paediatric red flag on audio: polydipsia/polyuria/vomiting/ketosis -> immediate same-day hospital referral.'],
  [105, 'ext1', 6, 'Sudden_hearing_loss_Helen_Brooks.md', 'Sudden unilateral hearing loss on audio -> distinguish conductive vs sudden sensorineural; urgent/same-day ENT pathway.'],
  [106, 'ext1', 1, 'Asthma_5_11_yr_old_Simone_Regis.md', 'NICE NG245 paediatric asthma: engage parent & child, check spacer technique, warn of montelukast neuropsychiatric risks.'],
  [107, 'ext1', 12, 'Incorrect_Prescribing_Duty_of_Candour_Margaret_Ellis.md', 'Duty of Candour: prompt unreserved apology, explain what happened & clinical safety plan, log learning event.'],
  [108, 'ext1', 12, 'Angry_Patient_Medication_Stopped_Aaron_Matthews.md', 'De-escalate anger waves calmly, acknowledge frustration, explore why medication mattered, negotiate safe alternatives.'],
  [109, 'ext1', 12, 'Possible_Cancer_Referral_Dilemma_Samantha_Barnes.md', 'Patient refusing urgent referral: explore root fear, state ultimate risk candidly, confirm capacity, tailored safety-net.'],
  [110, 'ext1', 8, "Gender_Dysphoria_Private_'Shared_Care'_Request_Rebecca_Spinney.md", 'RCGP Apr 2025 & NHSE Oct 2026: Affirming care, safe shared-care criteria, harm reduction & single NHS national waiting list.'],
  [111, 'ext1', 11, 'Thrombocytosis_Lung_Ca_Martin_Rees.md', 'Incidental cancer clue on phone: recognise unexplained thrombocytosis as cancer warning signal; urgent CXR & red-flag history.'],
  [112, 'ext1', 10, 'Phobia_Diazepam_Request_John_Carter.md', 'MHRA Jan 2026: Explain benzodiazepine risks (sedation, dependence, withdrawal) non-judgementally; psychological alternatives.'],
  [113, 'ext1', 12, 'Fit_Note_1_Phillip_Harrop.md', 'Occupational medicine: distinguish not fit vs may be fit for work with phased return/amended duties; explore workplace stress.'],
  [114, 'ext1', 1, 'Angry_Parent,_Health_Anxiety_Timothy_Barker.md', 'De-escalate parental fear masking as anger; thorough safety assessment + specific safety-net + agreed review plan.'],
  [115, 'ext1', 7, 'Third_Party_Information_Request_Jenny_Snow.md', 'Confidentiality on phone: never confirm/disclose without verified consent/LPA, yet listen attentively to safety concerns.'],
  [116, 'ext1', 5, 'Health_Anxiety_Brian_Adams.md', 'Tolerating uncertainty (D2.7): avoid feeding reassurance loops with unindicated scans; validate distress & offer CBT.'],
  [117, 'ext1', 6, 'Husband_calling_wife_had_a_funny_turn_last_night_with_face_droop_and_arm_weakness_Dorothy_Haines.md', 'Acute TIA vs stroke proxy call: confirm symptoms resolved (ongoing -> 999), urgent TIA clinic, antiplatelet & DVLA advice.'],
  [118, 'ext1', 8, 'Sickle_Cell_Crisis_Daniel_Okoro.md', 'EDI & acute pain equity: avoid stigmatising opioid bias; screen chest/neuro/fever red flags -> urgent hospital analgesia.'],

  // Next Best · Tier 3–4 (Cases 119–145 · 27 new cases from Gemini Research Top 100)
  [119, 'ext2', 3, 'Type_II_Diabetes_Social_Anna_Harding.md', 'NICE NG28 (Feb 2026) + social deprivation: address cost/food barriers; initiate/optimise MR metformin + SGLT2i.'],
  [120, 'ext2', 4, 'Postural_Hypotension_and_Dehydration_Margaret_Grey.md', 'Polypharmacy & sick-day rules on audio: link dizziness to antihypertensives/dehydration; screen AKI/delirium; individualise BP.'],
  [121, 'ext2', 11, 'Abnormal_liver_tests_Sanjay_Mehta.md', 'Structured LFT workup on audio: systematic liver screen, fibrosis risk stratification, non-judgemental alcohol/metabolic advice.'],
  [122, 'ext2', 8, 'Neutropenia_Ethnic_Variation_Adewale_Okafor.md', 'EDI diagnostics on audio: recognise benign ethnic variation after excluding infection/drugs/haem red flags; avoid invasive tests.'],
  [123, 'ext2', 9, 'Telephone_appointment_for_dizziness_Margaret_Wilson.md', 'Undifferentiated dizziness on phone: disentangle peripheral vertigo vs presyncope vs posterior-circulation stroke red flags.'],
  [124, 'ext2', 9, 'Rheumatoid_Arthritis_Patricia_McLennon.md', 'Early inflammatory arthritis: small-joint synovitis/morning stiffness -> urgent rheumatology referral without waiting for antibodies.'],
  [125, 'ext2', 9, 'Sleep_Apnoea_John_Roberts_.md', 'OSA + occupational driving: assess daytime sleepiness, urgent sleep clinic referral, clear DVLA stop-driving counselling.'],
  [126, 'ext2', 9, 'MND_Bulbar_ALS_Arthur_Thompson.md', 'High-complexity neurology: bulbar dysarthria/dysphagia red flags -> urgent neurology referral, swallow safety & uncertainty.'],
  [127, 'ext2', 3, 'Pancreatic_Cancer_Poor_Diabetic_Control_Jane_Morris.md', 'Hidden malignancy signal: new/worsening glycaemic control with weight loss/abdominal symptoms -> urgent pancreatic imaging.'],
  [128, 'ext2', 9, 'Myeloma_Candice_Bartholomew.md', 'Myeloma workup: persistent bone/back pain or fragility fracture in older adult -> FBC, calcium, renal, inflammatory & paraprotein.'],
  [129, 'ext2', 2, 'Suspected_Miscarriage_Jessica_Chen.md', 'Early pregnancy emergency + grief: rule out ectopic pregnancy explicitly (immediate ED/EPAU if red flags); compassionate care.'],
  [130, 'ext2', 2, 'Obstetric_Cholestasis_Catherine_Okafor.md', 'Late-pregnancy pruritus: urgent LFTs/bile acids & prompt maternity referral; fetal movements; RSV (>=28w) & pertussis vaccines.'],
  [131, 'ext2', 2, 'Erectile_Dysfunction_Michael_Johnson.md', 'Embarrassed patient + vascular marker: safe space, screen CVD/diabetes/meds (SSRIs/finasteride), check PDE-5i contraindications.'],
  [132, 'ext2', 5, 'Bipolar_Hypomania_John_Farrow.md', 'Risk, insight & prescribing: screen overspending/driving/psychosis/self-harm; stop antidepressant monotherapy; urgent CMHT.'],
  [133, 'ext2', 5, 'Zopiclone_withdrawal_after_abrupt_cessation_of_sleep_medication_Leonardo_Alessi.md', 'MHRA Jan 2026 Z-drugs: non-judgemental language, recognise acute withdrawal, agree gradual tapering & non-drug sleep strategies.'],
  [134, 'ext2', 1, 'Contraception_Teenager_Lacey_Clarke.md', 'Fraser competence + UKMEC 2025/MHRA Dec 2026: screen exploitation/partner age, offer LARC/condoms, desogestrel/etonogestrel advice.'],
  [135, 'ext2', 4, 'Dementia_Paramedic_Consultation_Delerium_Hilary_Rosebottom.md', 'Acute delirium vs dementia colleague call: check obs/sepsis/AKI/meds; align admission vs community care with ReSPECT/wishes.'],
  [136, 'ext2', 10, 'Pharmacist_calling_about_a_prescription_you_signed_Imran_Shah.md', 'Prescribing error collaboration: thank pharmacist non-defensively, halt dispensing, contact patient transparently, log learning event.'],
  [137, 'ext2', 6, 'Care_Home_Nurse_Acute_Limb_Ischaemia_John_Dunn.md', 'Acute limb ischaemia colleague call: immediate emergency transfer balanced against frailty/ReSPECT wishes; analgesia & handover.'],
  [138, 'ext2', 4, 'Palliative_Care_Nurse_Request_John_Riley.md', 'NICE NG31 anticipatory prescribing colleague call: review baseline symptoms/renal status; prescribe individualised PRN meds.'],
  [139, 'ext2', 12, 'Debriefing_ANP_Managing_Mistakes_Joanna_Gray.md', 'Clinical leadership & psychological safety: prioritise patient safety/candour first, support distressed colleague, learning review.'],
  [140, 'ext2', 7, 'Safeguarding_Back_Pain_Jasmine_Smith.md', 'Hidden domestic abuse clue: uncover coercive control behind somatic back pain; verify privacy, assess safety/children, support.'],
  [141, 'ext2', 7, 'Domestic_Abuse_Forced_Marriage_Aisha_Khan.md', 'Honour-based abuse / forced marriage: never involve family/family interpreters; assess travel/safety risk, specialist safety plan.'],
  [142, 'ext2', 7, 'Carer_Breakdown_Safeguarding_Jane_Smith.md', 'Adult safeguarding & carer burnout: recognise exhaustion causing unsafe care; compassionate validation + adult social care/respite.'],
  [143, 'ext2', 7, 'LD_Reflux_in_a_Non_Verbal_Individual_Amir_Rahman.md', 'Reasonable adjustments & diagnostic overshadowing: engage patient directly alongside carer; investigate physical pain/reflux.'],
  [144, 'ext2', 7, 'COPD_Exacerbation_in_a_Homeless_Patient_John_Doe.md', 'Inclusion health + Oct 2026 vaccine update: pragmatic exacerbation care addressing housing barriers + offer pneumococcal vaccine.'],
  [145, 'ext2', 8, 'Female_Genital_Mutilation_Fatima_Yusuf.md', 'FGM safeguarding & sensitivity: distinguish adult FGM (specialist clinic + daughters risk check) vs under-18 mandatory police report.'],

  // 2025–2026 Guideline-Update Addendum (Cases 146–157 · A1–A12)
  [146, 'ext3', 10, 'Type_II_Diabetes_New_John_Johnson.md', 'NICE NG28 (Feb 2026): Default first-line MR metformin + SGLT2i dual therapy (triple with SC semaglutide <=1 mg if ASCVD).'],
  [147, 'ext3', 10, 'Wants_to_change_contraception_keeps_forgetting_the_pill_Nia_Campbell.md', 'CoSRH UKMEC 2025 & MHRA Dec 2026: LARC counselling + desogestrel/etonogestrel meningioma contraindication & risk communication.'],
  [148, 'ext3', 10, 'Androgenic_Alopecia_Jeremy_Crafter.md', 'MHRA May 2026: Finasteride 1 mg psychiatric/suicidal thoughts & sexual dysfunction safety counselling.'],
  [149, 'ext3', 1, 'Ethan_booked_an_appointment_to_discuss_his_skin_and_treatment_options_Ethan_Brooks.md', 'MHRA Jan 2026: Isotretinoin under-18 second-prescriber rule removed; BAD video, 2-page risk form, mental/sexual monitoring.'],
  [150, 'ext3', 5, 'Smoking_Cessation_Charleen_Dillon.md', 'NICE NG209 (Feb 2025): Cytisine (25-day regimen) and varenicline alongside combination NRT & adult nicotine vapes.'],
  [151, 'ext3', 2, 'STI_Prophylaxis_Ryan_Anderson.md', 'BASHH 2025–2026: DoxyPEP (200 mg 24–72h) + 4CMenB gonorrhoea vaccine via GUM + HIV PrEP.'],
  [152, 'ext3', 2, 'Endometriosis_Sarah_Jones.md', 'NICE NG73 (Nov 2024): Offer TVUS in primary care even if exam normal; scan, initial treatment & referral run in parallel.'],
  [153, 'ext3', 3, 'Ulcerative_colitis_flare_with_increased_bowel_frequency_Laura_Bennett.md', 'MHRA Dec 2025: Acute UC flare escalation + mesalazine idiopathic intracranial hypertension (IIH) symptom warning.'],
  [154, 'ext3', 10, 'Dysuria_frequency_and_urgency_fourth_UTI_in_6_months_Carla_Mendes.md', 'NICE NG112 (Dec 2024): Methenamine hippurate non-antibiotic prophylaxis + vaginal oestrogen before daily antibiotics.'],
  [155, 'ext3', 4, 'Fragility_Fracture_Gillian_Grace.md', 'NOGG Dec 2024: Prompt bisphosphonate post-fracture, IV zoledronate 1st-line post-hip fracture via FLS, 5-yr/3-yr review.'],
  [156, 'ext3', 1, 'Gender_Dysphoria_Adolescent_James_Schofield.md', 'Jan 2025 statutory ban: Under-18 puberty blockers banned; refer via local CAMHS (not direct to tertiary CYP clinic).'],
  [157, 'ext3', 5, 'Gambling_Disorder_Martin_Hoyland.md', 'NICE NG248 (Jan 2025): Routine screening, immediate suicide risk assessment, check aripiprazole trigger, NHS gambling clinic.'],
];

const normKey = f => String(f || '').replace(/\.md$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const CEG_NAMES = {
  1: 'Children & Young People',
  2: 'Gender, Reproductive & Sexual Health',
  3: 'Long-Term Conditions & Cancer',
  4: 'Older Adults, Frailty & End of Life',
  5: 'Mental Health',
  6: 'Urgent & Unscheduled Care',
  7: 'Health Disadvantage & Vulnerabilities',
  8: 'Ethnicity, Culture & Diversity',
  9: 'Genetics & Undifferentiated Disease',
  10: 'Prescribing, Medicines & Multimorbidity',
  11: 'Cancer & Diagnostic Complexity',
  12: 'Professional Conversations & Dilemmas',
};

export function cegName(n) {
  return CEG_NAMES[n] || (Number.isInteger(n) && n > 0 ? `Clinical Group ${n}` : '');
}

export const STUDY_PLAN_ENTRIES = RAW_ENTRIES.map(([rank, week, ceg, matchFile, focus]) => {
  const wk = WEEK_BY_ID.get(week);
  const tier = week === 'mock' ? 'mock' : week === 'ext3' ? 'updates' : (week === 'ext1' || week === 'ext2') ? 'extended' : 'core';
  return {
    rank,
    week,
    tier,
    weekShort: wk?.short || week.toUpperCase(),
    weekLabel: wk?.label || week,
    ceg,
    cegName: cegName(ceg),
    mock: week === 'mock',
    mockOrder: MOCK_ORDER.get(rank) || null,
    matchFile,
    focus,
  };
});

const BY_EXACT = new Map(STUDY_PLAN_ENTRIES.map(e => [e.matchFile.toLowerCase(), e]));
const BY_NORM = new Map(STUDY_PLAN_ENTRIES.map(e => [normKey(e.matchFile), e]));

export function matchStudyPlan(file) {
  if (!file) return null;
  const exact = BY_EXACT.get(String(file).toLowerCase());
  if (exact) return exact;
  return BY_NORM.get(normKey(file)) || null;
}
