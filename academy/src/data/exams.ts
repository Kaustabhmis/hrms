// Master registry of every board and exam on BISCS Academy.
// Source of truth: CLAUDE.md §1 (platform scope) and §3 (negative marking).
// Negative marks are the deduction per wrong answer, in marks, as defined by
// CLAUDE.md §3. Exams not named there take the nearest rule from the same
// group; those are flagged with `markingNote`.

export type CategorySlug =
  | "school-boards"
  | "engineering-medical"
  | "cuet-management-law"
  | "design-hospitality-agriculture"
  | "govt-defence-psu"
  | "commerce-professional";

export interface Category {
  slug: CategorySlug;
  name: string;
  description: string;
}

export interface Exam {
  slug: string;
  name: string;
  fullName: string;
  category: CategorySlug;
  description: string;
  subjects: string[];
  negativeMarks: number;
  markingNote?: string;
}

export const CATEGORIES: Category[] = [
  {
    slug: "school-boards",
    name: "School Boards",
    description: "CBSE, ICSE/ISC, state boards and NIOS for Classes 9–12.",
  },
  {
    slug: "engineering-medical",
    name: "Engineering & Medical",
    description: "NEET, JEE and state-level engineering and medical entrances.",
  },
  {
    slug: "cuet-management-law",
    name: "CUET, Management & Law",
    description: "University entrance, MBA, and law admission tests.",
  },
  {
    slug: "design-hospitality-agriculture",
    name: "Design, Hospitality & Agriculture",
    description: "Design institute, hotel management and agriculture entrances.",
  },
  {
    slug: "govt-defence-psu",
    name: "Govt, Defence, Teaching & PSU",
    description: "UPSC, SSC, banking, railways, defence, teaching and PSU recruitment.",
  },
  {
    slug: "commerce-professional",
    name: "Commerce & Professional",
    description: "Chartered Accountancy, Company Secretary and Cost & Management Accountancy.",
  },
];

const SCHOOL_SUBJECTS_SR = ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Economics", "Accountancy", "Business Studies", "History", "Political Science", "Geography", "Computer Science"];
const BENGAL_SUBJECTS = ["Bengali", "English", "Mathematics", "Physical Science", "Life Science", "History", "Geography"];

export const EXAMS: Exam[] = [
  // ------------------------------------------------------------------
  // 1. School Boards (negative marking: 0)
  // ------------------------------------------------------------------
  { slug: "cbse", name: "CBSE", fullName: "Central Board of Secondary Education", category: "school-boards", description: "NCERT-aligned notes and timed tests for CBSE Classes 9–12.", subjects: SCHOOL_SUBJECTS_SR, negativeMarks: 0 },
  { slug: "cisce", name: "ICSE & ISC", fullName: "Council for the Indian School Certificate Examinations", category: "school-boards", description: "ICSE (Class 10) and ISC (Class 12) syllabus preparation.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English Language", "History & Civics", "Geography", "Economics", "Commercial Studies"], negativeMarks: 0 },
  { slug: "nios", name: "NIOS", fullName: "National Institute of Open Schooling", category: "school-boards", description: "Open-schooling curriculum for Secondary and Senior Secondary levels.", subjects: ["Science", "Mathematics", "English", "Social Science", "Hindi", "Accountancy", "Business Studies"], negativeMarks: 0 },
  { slug: "wbbse", name: "WBBSE", fullName: "West Bengal Board of Secondary Education", category: "school-boards", description: "Madhyamik (Class 10) preparation for West Bengal students.", subjects: BENGAL_SUBJECTS, negativeMarks: 0 },
  { slug: "wbchse", name: "WBCHSE", fullName: "West Bengal Council of Higher Secondary Education", category: "school-boards", description: "Higher Secondary (Class 12) preparation for West Bengal students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Bengali", "Economics", "Accountancy", "Political Science", "History", "Geography"], negativeMarks: 0 },
  { slug: "maharashtra-board", name: "MSBSHSE", fullName: "Maharashtra State Board of Secondary and Higher Secondary Education", category: "school-boards", description: "Maharashtra SSC and HSC board preparation.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Marathi", "Economics", "Accountancy", "History", "Geography"], negativeMarks: 0 },
  { slug: "up-board", name: "UP Board", fullName: "Uttar Pradesh Board of High School and Intermediate Education (UPMSP)", category: "school-boards", description: "High School and Intermediate preparation for Uttar Pradesh students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "Hindi", "English", "Sanskrit", "Economics", "History", "Geography"], negativeMarks: 0 },
  { slug: "tamil-nadu-board", name: "Tamil Nadu Board", fullName: "Tamil Nadu State Board of School Examinations", category: "school-boards", description: "Tamil Nadu State Board Class 10 and 12 preparation.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Tamil", "Economics", "Accountancy", "Commerce", "History"], negativeMarks: 0 },
  { slug: "karnataka-board", name: "Karnataka Board", fullName: "Karnataka Secondary Education Examination Board (KSEAB)", category: "school-boards", description: "SSLC and PUC preparation for Karnataka students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Kannada", "Economics", "Accountancy", "Political Science", "History"], negativeMarks: 0 },
  { slug: "kerala-board", name: "Kerala Board", fullName: "Kerala State Board of Public Examinations (SSLC and Higher Secondary)", category: "school-boards", description: "SSLC and Higher Secondary preparation for Kerala students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Malayalam", "Economics", "Accountancy", "History"], negativeMarks: 0 },
  { slug: "bihar-board", name: "Bihar Board", fullName: "Bihar School Examination Board (BSEB)", category: "school-boards", description: "Matric and Intermediate preparation for Bihar students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Hindi", "Economics", "Political Science", "History"], negativeMarks: 0 },
  { slug: "rajasthan-board", name: "Rajasthan Board", fullName: "Board of Secondary Education, Rajasthan (RBSE)", category: "school-boards", description: "Secondary and Senior Secondary preparation for Rajasthan students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Hindi", "Economics", "Political Science", "History"], negativeMarks: 0 },
  { slug: "gujarat-board", name: "Gujarat Board", fullName: "Gujarat Secondary and Higher Secondary Education Board (GSEB)", category: "school-boards", description: "SSC and HSC preparation for Gujarat students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Gujarati", "Economics", "Accountancy"], negativeMarks: 0 },
  { slug: "mp-board", name: "MP Board", fullName: "Madhya Pradesh Board of Secondary Education (MPBSE)", category: "school-boards", description: "High School and Higher Secondary preparation for Madhya Pradesh students.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English", "Hindi", "Economics", "Political Science", "History"], negativeMarks: 0 },

  // ------------------------------------------------------------------
  // 2. Engineering & Medical (JEE / NEET family: 1)
  // ------------------------------------------------------------------
  { slug: "neet-ug", name: "NEET UG", fullName: "National Eligibility cum Entrance Test (Undergraduate)", category: "engineering-medical", description: "Medical entrance for MBBS, BDS, AYUSH and veterinary courses.", subjects: ["Physics", "Chemistry", "Biology"], negativeMarks: 1 },
  { slug: "neet-pg", name: "NEET PG", fullName: "National Eligibility cum Entrance Test (Postgraduate)", category: "engineering-medical", description: "Postgraduate medical entrance for MD, MS and diploma courses.", subjects: ["Anatomy", "Physiology", "Biochemistry", "Pathology", "Pharmacology", "Medicine", "Surgery", "Community Medicine"], negativeMarks: 1 },
  { slug: "jee-main", name: "JEE Main", fullName: "Joint Entrance Examination (Main)", category: "engineering-medical", description: "Gateway to NITs, IIITs and CFTIs, and eligibility for JEE Advanced.", subjects: ["Physics", "Chemistry", "Mathematics"], negativeMarks: 1 },
  { slug: "jee-advanced", name: "JEE Advanced", fullName: "Joint Entrance Examination (Advanced)", category: "engineering-medical", description: "Entrance to the IITs for top JEE Main qualifiers.", subjects: ["Physics", "Chemistry", "Mathematics"], negativeMarks: 1 },
  { slug: "bitsat", name: "BITSAT", fullName: "Birla Institute of Technology and Science Admission Test", category: "engineering-medical", description: "Entrance for BITS Pilani, Goa, Hyderabad and Dubai campuses.", subjects: ["Physics", "Chemistry", "Mathematics", "English Proficiency", "Logical Reasoning"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "viteee", name: "VITEEE", fullName: "VIT Engineering Entrance Examination", category: "engineering-medical", description: "Admission to B.Tech programmes at VIT campuses.", subjects: ["Physics", "Chemistry", "Mathematics", "English", "Aptitude"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "srmjeee", name: "SRMJEEE", fullName: "SRM Joint Engineering Entrance Examination", category: "engineering-medical", description: "Admission to B.Tech programmes at SRM Institute of Science and Technology.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology", "English"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "comedk-uget", name: "COMEDK UGET", fullName: "Consortium of Medical, Engineering and Dental Colleges of Karnataka — UG Entrance Test", category: "engineering-medical", description: "Entrance for engineering colleges across Karnataka.", subjects: ["Physics", "Chemistry", "Mathematics", "English", "Aptitude"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "mht-cet", name: "MHT CET", fullName: "Maharashtra Common Entrance Test", category: "engineering-medical", description: "Engineering and pharmacy admissions in Maharashtra.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "kcet", name: "KCET", fullName: "Karnataka Common Entrance Test", category: "engineering-medical", description: "Engineering, medical and allied admissions in Karnataka.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "eapcet", name: "EAPCET", fullName: "Engineering, Agriculture and Pharmacy Common Entrance Test (Telangana & Andhra Pradesh)", category: "engineering-medical", description: "Engineering, agriculture and pharmacy admissions in Telugu states.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },
  { slug: "wbjee", name: "WBJEE", fullName: "West Bengal Joint Entrance Examination", category: "engineering-medical", description: "Engineering, pharmacy and architecture admissions in West Bengal.", subjects: ["Physics", "Chemistry", "Mathematics", "Biology"], negativeMarks: 1, markingNote: "Negative marking set to the JEE/NEET rule of 1 by default; confirm against the official notification." },

  // ------------------------------------------------------------------
  // 3. CUET, Management & Law (CUET: 1; others as noted)
  // ------------------------------------------------------------------
  { slug: "cuet-ug", name: "CUET UG", fullName: "Common University Entrance Test (Undergraduate)", category: "cuet-management-law", description: "Central university admissions for UG programmes.", subjects: ["English", "Hindi", "General Test", "Mathematics", "Physics", "Chemistry", "Biology", "Economics", "Accountancy", "History", "Political Science", "Geography"], negativeMarks: 1 },
  { slug: "cuet-pg", name: "CUET PG", fullName: "Common University Entrance Test (Postgraduate)", category: "cuet-management-law", description: "Central university admissions for PG programmes.", subjects: ["Subject-specific paper", "General Aptitude", "Quantitative Reasoning", "Logical Reasoning"], negativeMarks: 1 },
  { slug: "cat", name: "CAT", fullName: "Common Admission Test", category: "cuet-management-law", description: "Admission to IIMs and leading management institutes.", subjects: ["Quantitative Aptitude", "Verbal Ability", "Data Interpretation & Logical Reasoning"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "xat", name: "XAT", fullName: "Xavier Aptitude Test", category: "cuet-management-law", description: "Admission to XLRI and partner management programmes.", subjects: ["Verbal & Logical Ability", "Decision Making", "Quantitative Ability", "General Knowledge"], negativeMarks: 0.25, markingNote: "Negative marking set to the 0.25 rule by default; confirm against the official notification." },
  { slug: "snap", name: "SNAP", fullName: "Symbiosis National Aptitude Test", category: "cuet-management-law", description: "Admission to Symbiosis institutes for MBA programmes.", subjects: ["General English", "Quantitative Skills", "Logical Reasoning", "Analytical Reasoning", "General Awareness"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "nmat", name: "NMAT", fullName: "NMIMS Management Aptitude Test", category: "cuet-management-law", description: "Admission to NMIMS management programmes.", subjects: ["Language Skills", "Quantitative Skills", "Logical Reasoning"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "cmat", name: "CMAT", fullName: "Common Management Admission Test", category: "cuet-management-law", description: "National MBA entrance conducted by NTA.", subjects: ["Quantitative Techniques", "Logical Reasoning", "Language Comprehension", "General Awareness", "Innovation & Entrepreneurship"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "mat", name: "MAT", fullName: "Management Aptitude Test (AIMA)", category: "cuet-management-law", description: "Management aptitude test accepted by many MBA colleges.", subjects: ["Language Comprehension", "Mathematical Skills", "Data Analysis & Sufficiency", "Intelligence & Critical Reasoning", "Indian & Global Environment"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "clat", name: "CLAT", fullName: "Common Law Admission Test", category: "cuet-management-law", description: "Admission to National Law Universities (integrated and PG).", subjects: ["English Language", "Current Affairs & GK", "Legal Reasoning", "Logical Reasoning", "Quantitative Techniques"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "ailet", name: "AILET", fullName: "All India Law Entrance Test (NLU Delhi)", category: "cuet-management-law", description: "Admission to the National Law University, Delhi.", subjects: ["English", "Current Affairs & GK", "Legal Aptitude", "Logical Reasoning", "Quantitative Techniques"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },

  // ------------------------------------------------------------------
  // 4. Design, Hospitality & Agriculture (negative marking set by default)
  // ------------------------------------------------------------------
  { slug: "nid-dat", name: "NID DAT", fullName: "National Institute of Design Design Aptitude Test", category: "design-hospitality-agriculture", description: "Admission to NID's design programmes.", subjects: ["Creative Ability", "Visualisation", "Observation", "Analytical Reasoning", "Studio Test"], negativeMarks: 0, markingNote: "Set to 0 by default because the NID DAT is largely descriptive; confirm against the official notification." },
  { slug: "uceed", name: "UCEED", fullName: "Undergraduate Common Entrance Examination for Design (IIT Bombay)", category: "design-hospitality-agriculture", description: "Admission to B.Des programmes at IITs.", subjects: ["Visualisation", "Observation", "Design Thinking", "Analytical Reasoning", "Environment & Society"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "ceed", name: "CEED", fullName: "Common Entrance Examination for Design (IIT Bombay)", category: "design-hospitality-agriculture", description: "Admission to M.Des programmes at IITs.", subjects: ["Design Fundamentals", "Visualisation", "Environment & Society", "Analytical Reasoning"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "nift-entrance", name: "NIFT Entrance", fullName: "National Institute of Fashion Technology Entrance Examination", category: "design-hospitality-agriculture", description: "Admission to NIFT fashion, design and management programmes.", subjects: ["General Ability Test", "Creative Ability Test", "Situation Test (Studio)"], negativeMarks: 0.25, markingNote: "Negative marking set to the 0.25 rule by default; confirm against the official notification." },
  { slug: "nchmct-jee", name: "NCHMCT JEE", fullName: "National Council for Hotel Management Joint Entrance Examination", category: "design-hospitality-agriculture", description: "Admission to BSc Hospitality & Hotel Administration programmes.", subjects: ["General Awareness", "Quantitative Ability", "Reasoning", "English Comprehension", "Aptitude for Hospitality"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },
  { slug: "icar-aieea", name: "ICAR AIEEA", fullName: "ICAR All India Entrance Examination for Admission (Agriculture)", category: "design-hospitality-agriculture", description: "Admission to undergraduate agriculture programmes at ICAR institutes.", subjects: ["Biology", "Physics", "Chemistry", "Mathematics", "Agriculture Awareness"], negativeMarks: 1, markingNote: "Negative marking set to 1 by default; confirm against the official notification." },

  // ------------------------------------------------------------------
  // 5. Govt, Defence, Teaching & PSU
  // ------------------------------------------------------------------
  { slug: "upsc-cse", name: "UPSC CSE", fullName: "Union Public Service Commission — Civil Services Examination", category: "govt-defence-psu", description: "Prelims, Mains and Interview for IAS, IPS, IFS and allied services.", subjects: ["General Studies Paper I", "CSAT (Paper II)", "Indian Polity", "Indian Economy", "Geography", "History", "Environment & Ecology", "Science & Technology"], negativeMarks: 0.33 },
  { slug: "upsc-nda", name: "UPSC NDA", fullName: "National Defence Academy & Naval Academy Examination", category: "govt-defence-psu", description: "Entrance to NDA for Army, Navy and Air Force cadets.", subjects: ["Mathematics", "General Ability Test"], negativeMarks: 0.33 },
  { slug: "upsc-cds", name: "UPSC CDS", fullName: "Combined Defence Services Examination", category: "govt-defence-psu", description: "Entry to IMA, INA, AFA and OTA.", subjects: ["English", "General Knowledge", "Elementary Mathematics"], negativeMarks: 0.33 },
  { slug: "upsc-capf", name: "UPSC CAPF", fullName: "Central Armed Police Forces (Assistant Commandant) Examination", category: "govt-defence-psu", description: "Assistant Commandant recruitment for BSF, CRPF, CISF, ITBP and SSB.", subjects: ["General Ability & Intelligence", "General Studies & General Engineering", "Essay & Comprehension"], negativeMarks: 0.33 },
  { slug: "upsc-ies", name: "UPSC IES (ESE)", fullName: "Engineering Services Examination — Indian Engineering Services", category: "govt-defence-psu", description: "Engineering services recruitment for Government of India.", subjects: ["Civil Engineering", "Mechanical Engineering", "Electrical Engineering", "Electronics & Telecommunication", "General Studies & Engineering Aptitude"], negativeMarks: 0.33 },
  { slug: "upsc-cms", name: "UPSC CMS", fullName: "Combined Medical Services Examination", category: "govt-defence-psu", description: "Medical officer recruitment for Central Government services.", subjects: ["General Medicine", "Surgery", "Paediatrics", "Gynaecology", "Preventive & Social Medicine", "General Studies"], negativeMarks: 0.33 },
  { slug: "ssc-cgl", name: "SSC CGL", fullName: "Staff Selection Commission — Combined Graduate Level", category: "govt-defence-psu", description: "Graduate-level recruitment across Central Government ministries.", subjects: ["General Intelligence & Reasoning", "General Awareness", "Quantitative Aptitude", "English Comprehension"], negativeMarks: 0.25 },
  { slug: "ssc-chsl", name: "SSC CHSL", fullName: "Staff Selection Commission — Combined Higher Secondary Level", category: "govt-defence-psu", description: "10+2 level recruitment for LDC, DEO and PA/SA posts.", subjects: ["General Intelligence & Reasoning", "General Awareness", "Quantitative Aptitude", "English Language"], negativeMarks: 0.25 },
  { slug: "ssc-mts", name: "SSC MTS", fullName: "Staff Selection Commission — Multi-Tasking Staff", category: "govt-defence-psu", description: "Matriculation-level recruitment for multi-tasking staff.", subjects: ["General Intelligence & Reasoning", "Numerical Aptitude", "English Language", "General Awareness"], negativeMarks: 0.25 },
  { slug: "ssc-gd", name: "SSC GD", fullName: "Staff Selection Commission — General Duty Constable", category: "govt-defence-psu", description: "Constable recruitment for BSF, CISF, CRPF, ITBP, SSB and NIA.", subjects: ["General Intelligence & Reasoning", "General Knowledge & Awareness", "Elementary Mathematics", "English/Hindi"], negativeMarks: 0.25 },
  { slug: "ssc-cpo", name: "SSC CPO", fullName: "Staff Selection Commission — Central Police Organisation (Sub-Inspector)", category: "govt-defence-psu", description: "Sub-Inspector recruitment for Delhi Police and CAPFs.", subjects: ["General Intelligence & Reasoning", "General Awareness", "Quantitative Aptitude", "English Comprehension"], negativeMarks: 0.25 },
  { slug: "ssc-je", name: "SSC JE", fullName: "Staff Selection Commission — Junior Engineer", category: "govt-defence-psu", description: "Junior Engineer recruitment in Central Government departments.", subjects: ["General Intelligence & Reasoning", "General Awareness", "General Engineering (Civil / Electrical / Mechanical)"], negativeMarks: 0.25 },
  { slug: "ssc-stenographer", name: "SSC Stenographer", fullName: "Staff Selection Commission — Stenographer (Grade C & D)", category: "govt-defence-psu", description: "Stenographer recruitment for Central Government offices.", subjects: ["General Intelligence & Reasoning", "General Awareness", "English Language & Comprehension", "Quantitative Aptitude"], negativeMarks: 0.25 },
  { slug: "ibps-po", name: "IBPS PO", fullName: "Institute of Banking Personnel Selection — Probationary Officer", category: "govt-defence-psu", description: "Probationary Officer recruitment for public sector banks.", subjects: ["English Language", "Quantitative Aptitude", "Reasoning Ability", "General/Economy/Banking Awareness", "Computer Aptitude"], negativeMarks: 0.25 },
  { slug: "ibps-clerk", name: "IBPS Clerk", fullName: "Institute of Banking Personnel Selection — Clerk", category: "govt-defence-psu", description: "Clerical cadre recruitment for public sector banks.", subjects: ["English Language", "Numerical Ability", "Reasoning Ability", "General Awareness", "Computer Aptitude"], negativeMarks: 0.25 },
  { slug: "ibps-so", name: "IBPS SO", fullName: "Institute of Banking Personnel Selection — Specialist Officer", category: "govt-defence-psu", description: "Specialist officer recruitment (IT, Agriculture, Law, HR and more).", subjects: ["English Language", "Reasoning & Computer Aptitude", "Professional Knowledge", "Data Analysis"], negativeMarks: 0.25 },
  { slug: "ibps-rrb", name: "IBPS RRB", fullName: "Institute of Banking Personnel Selection — Regional Rural Banks", category: "govt-defence-psu", description: "Officer and Office Assistant recruitment for Regional Rural Banks.", subjects: ["English Language", "Numerical Ability", "Reasoning Ability", "General Awareness", "Computer Aptitude"], negativeMarks: 0.25 },
  { slug: "sbi-po", name: "SBI PO", fullName: "State Bank of India — Probationary Officer", category: "govt-defence-psu", description: "Probationary Officer recruitment for the State Bank of India.", subjects: ["English Language", "Quantitative Aptitude", "Reasoning & Computer Aptitude", "General/Economy/Banking Awareness"], negativeMarks: 0.25 },
  { slug: "sbi-clerk", name: "SBI Clerk", fullName: "State Bank of India — Junior Associate (Clerk)", category: "govt-defence-psu", description: "Junior Associate recruitment for the State Bank of India.", subjects: ["English Language", "Numerical Ability", "Reasoning Ability", "General/Financial Awareness"], negativeMarks: 0.25 },
  { slug: "rbi-grade-b", name: "RBI Grade B", fullName: "Reserve Bank of India — Grade B Officer", category: "govt-defence-psu", description: "Officer recruitment for the Reserve Bank of India.", subjects: ["General Awareness", "English", "Quantitative Aptitude", "Reasoning", "Economic & Social Issues", "Finance & Management"], negativeMarks: 0.25 },
  { slug: "rbi-assistant", name: "RBI Assistant", fullName: "Reserve Bank of India — Assistant", category: "govt-defence-psu", description: "Assistant recruitment for the Reserve Bank of India.", subjects: ["English Language", "Quantitative Aptitude", "Reasoning Ability", "General Awareness", "Computer Knowledge"], negativeMarks: 0.25 },
  { slug: "nabard-grade-a", name: "NABARD Grade A", fullName: "National Bank for Agriculture and Rural Development — Grade A", category: "govt-defence-psu", description: "Development Assistant and officer recruitment for NABARD.", subjects: ["General Awareness", "English", "Quantitative Aptitude", "Reasoning", "Economic & Social Issues", "Agriculture & Rural Development"], negativeMarks: 0.25 },
  { slug: "lic-aao", name: "LIC AAO", fullName: "Life Insurance Corporation of India — Assistant Administrative Officer", category: "govt-defence-psu", description: "Administrative officer recruitment for LIC.", subjects: ["Reasoning & Computer Aptitude", "English Language", "Quantitative Aptitude", "General Awareness", "Insurance & Financial Market"], negativeMarks: 0.25 },
  { slug: "lic-ado", name: "LIC ADO", fullName: "Life Insurance Corporation of India — Apprentice Development Officer", category: "govt-defence-psu", description: "Development officer recruitment for LIC agency and sales.", subjects: ["Reasoning", "Quantitative Aptitude", "English", "General Awareness", "Insurance & Financial Market"], negativeMarks: 0.25 },
  { slug: "rrb-ntpc", name: "RRB NTPC", fullName: "Railway Recruitment Board — Non-Technical Popular Categories", category: "govt-defence-psu", description: "Non-technical recruitment for Indian Railways, including graduate and undergraduate posts.", subjects: ["General Awareness", "Mathematics", "General Intelligence & Reasoning"], negativeMarks: 0.25 },
  { slug: "rrb-je", name: "RRB JE", fullName: "Railway Recruitment Board — Junior Engineer", category: "govt-defence-psu", description: "Junior Engineer recruitment for Indian Railways.", subjects: ["General Awareness", "Mathematics", "General Intelligence & Reasoning", "Technical Ability (Civil / Mechanical / Electrical)"], negativeMarks: 0.25 },
  { slug: "rrb-alp", name: "RRB ALP", fullName: "Railway Recruitment Board — Assistant Loco Pilot", category: "govt-defence-psu", description: "Assistant Loco Pilot recruitment for Indian Railways.", subjects: ["Mathematics", "General Intelligence & Reasoning", "General Science", "General Awareness", "Technical Ability"], negativeMarks: 0.25 },
  { slug: "rrb-group-d", name: "RRB Group D", fullName: "Railway Recruitment Board — Group D", category: "govt-defence-psu", description: "Level-1 recruitment for track maintainer, porter and other posts.", subjects: ["Mathematics", "General Intelligence & Reasoning", "General Science", "General Awareness & Current Affairs"], negativeMarks: 0.25 },
  { slug: "ctet", name: "CTET", fullName: "Central Teacher Eligibility Test", category: "govt-defence-psu", description: "Eligibility test for teaching in Central Government schools (Paper I and II).", subjects: ["Child Development & Pedagogy", "Language I & II", "Mathematics", "Environmental Studies", "Science", "Social Studies"], negativeMarks: 0 },
  { slug: "afcat", name: "AFCAT", fullName: "Air Force Common Admission Test", category: "govt-defence-psu", description: "Entry to Flying Branch, Ground Duty (Technical and Non-Technical) of the Indian Air Force.", subjects: ["Verbal Ability", "General Awareness", "Numerical Ability", "Reasoning & Military Aptitude"], negativeMarks: 0.25, markingNote: "Negative marking set to the 0.25 rule by default; confirm against the official notification." },
  { slug: "agniveer", name: "Agniveer", fullName: "Agnipath Scheme Recruitment — Army, Navy and Air Force", category: "govt-defence-psu", description: "Short-service recruitment into the Indian Armed Forces.", subjects: ["General Science", "Mathematics", "General Knowledge", "Reasoning", "English/Hindi"], negativeMarks: 0.25, markingNote: "Negative marking set to the 0.25 rule by default; confirm against the official notification." },
  { slug: "csir-net", name: "CSIR NET", fullName: "Council of Scientific & Industrial Research — National Eligibility Test", category: "govt-defence-psu", description: "Eligibility for JRF and Assistant Professor in science subjects.", subjects: ["Mathematical Sciences", "Physical Sciences", "Chemical Sciences", "Life Sciences", "Earth Sciences", "Reasoning & Research Aptitude"], negativeMarks: 0.33, markingNote: "Negative marking set to the 0.33 rule by default; confirm against the official notification." },
  { slug: "ugc-net", name: "UGC NET", fullName: "University Grants Commission — National Eligibility Test", category: "govt-defence-psu", description: "Eligibility for JRF and Assistant Professor in universities.", subjects: ["Teaching & Research Aptitude", "Reading Comprehension", "Reasoning", "Information & Communication Technology", "Higher Education System", "Subject Paper"], negativeMarks: 0, markingNote: "Set to 0 by default because the UGC NET is not negatively marked; confirm against the official notification." },

  // ------------------------------------------------------------------
  // 6. Commerce & Professional
  // ------------------------------------------------------------------
  { slug: "ca-foundation", name: "CA Foundation", fullName: "Chartered Accountancy Foundation Course (ICAI)", category: "commerce-professional", description: "Entry-level ICAI course covering accounting, law, maths, statistics and economics.", subjects: ["Principles & Practice of Accounting", "Business Laws", "Business Mathematics, LR & Statistics", "Business Economics", "Business & Commercial Knowledge"], negativeMarks: 0, markingNote: "Set to 0 by default; confirm against the official ICAI scheme." },
  { slug: "ca-intermediate", name: "CA Intermediate", fullName: "Chartered Accountancy Intermediate Course (ICAI)", category: "commerce-professional", description: "Intermediate ICAI course in two groups.", subjects: ["Accounting", "Corporate & Other Laws", "Cost & Management Accounting", "Taxation", "Advanced Accounting", "Auditing & Assurance", "Enterprise Information Systems", "Financial Management", "Economics for Finance"], negativeMarks: 0, markingNote: "Set to 0 by default; confirm against the official ICAI scheme." },
  { slug: "ca-final", name: "CA Final", fullName: "Chartered Accountancy Final Course (ICAI)", category: "commerce-professional", description: "Final ICAI course, the last stage before membership.", subjects: ["Financial Reporting", "Advanced Financial Management", "Advanced Auditing & Professional Ethics", "Corporate & Economic Laws", "Strategic Management", "Strategic Cost Management", "Elective Papers"], negativeMarks: 0, markingNote: "Set to 0 by default; confirm against the official ICAI scheme." },
  { slug: "cs-executive", name: "CS Executive", fullName: "Company Secretaryship Executive Programme (ICSI)", category: "commerce-professional", description: "Executive stage of the ICSI Company Secretary programme.", subjects: ["Company Law", "Securities Laws & Capital Markets", "Economic, Business & Commercial Laws", "Tax Laws", "Financial, Treasury & Forex Management", "Company Accounts & Auditing"], negativeMarks: 0, markingNote: "Set to 0 by default; confirm against the official ICSI scheme." },
  { slug: "cma", name: "CMA", fullName: "Cost and Management Accountant (ICMAI)", category: "commerce-professional", description: "Cost and management accountancy course from ICMAI.", subjects: ["Fundamentals of Financial & Cost Accounting", "Business Laws & Ethics", "Business Mathematics & Statistics", "Economics", "Management & Cost Accounting", "Financial Management"], negativeMarks: 0, markingNote: "Set to 0 by default; confirm against the official ICMAI scheme." },
];

/** Lowercase, hyphenated slug used for subject URLs (e.g. "Political Science" -> "political-science"). */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function getCategory(slug: string): Category | undefined {
  return CATEGORIES.find((c) => c.slug === slug);
}

export function getExam(categorySlug: string, examSlug: string): Exam | undefined {
  return EXAMS.find((e) => e.category === categorySlug && e.slug === examSlug);
}

export function getExamBySlug(examSlug: string): Exam | undefined {
  return EXAMS.find((e) => e.slug === examSlug);
}

export function examsInCategory(categorySlug: string): Exam[] {
  return EXAMS.filter((e) => e.category === categorySlug);
}

export function subjectSlugs(exam: Exam): { name: string; slug: string }[] {
  return exam.subjects.map((name) => ({ name, slug: slugify(name) }));
}

/** Human-readable marking label, e.g. "No negative marking" or "−1 per wrong answer". */
export function markingLabel(negativeMarks: number): string {
  if (negativeMarks === 0) return "No negative marking";
  return `−${negativeMarks} per wrong answer`;
}
