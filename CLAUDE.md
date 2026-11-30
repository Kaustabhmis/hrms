# BISCS Academy — Master Architecture & Content Rules

## 1. Platform Scope
BISCS Academy is a comprehensive Indian EdTech platform covering 80+ School Boards and Competitive Exams:
- **School Boards:** CBSE, CISCE (ICSE & ISC), NIOS, WBBSE, WBCHSE, Maharashtra State Board (MSBSHSE), UP Board (UPMSP), Tamil Nadu State Board, Karnataka State Board (KSEAB), Kerala State Board, Bihar Board (BSEB), Rajasthan Board (RBSE), Gujarat Board (GSEB), MP Board (MPBSE).
- **Engineering & Medical:** NEET UG, NEET PG, JEE Main, JEE Advanced, BITSAT, VITEEE, SRMJEEE, COMEDK UGET, MHT CET, KCET, EAPCET, WBJEE.
- **CUET, Management & Law:** CUET UG, CUET PG, CAT, XAT, SNAP, NMAT, CMAT, MAT, CLAT, AILET.
- **Design, Hospitality & Agriculture:** NID DAT, UCEED, CEED, NIFT Entrance Exam, NCHMCT JEE, ICAR AIEEA.
- **Govt, Defence, Teaching & PSU (UPSC, SSC, Banking, Railways):** UPSC CSE, UPSC NDA, UPSC CDS, UPSC CAPF, UPSC IES (ESE), UPSC CMS, SSC CGL, SSC CHSL, SSC MTS, SSC GD, SSC CPO, SSC JE, SSC Stenographer, IBPS PO, IBPS Clerk, IBPS SO, IBPS RRB, SBI PO, SBI Clerk, RBI Grade B, RBI Assistant, NABARD Grade A, LIC AAO, LIC ADO, RRB NTPC, RRB JE, RRB ALP, RRB Group D, CTET, AFCAT, Agniveer (Army, Navy, Air Force), CSIR NET, UGC NET.
- **Commerce & Professional:** CA Foundation, CA Intermediate, CA Final, CS Executive, CMA.

## 2. Subscription & Access Tiers (INR)
- **Free (`free`):** Access to Chapters 1–2 of every subject + 1 global sample timed MCQ test.
- **Study Plan (`study_100` — ₹100/month):** Unlimited access to all MDX study notes, formulas, solved examples, and chapter practice MCQs across all 80+ boards/exams. No mock tests.
- **Premium Plan (`premium_300` — ₹300/month):** Unlimited access to all study notes + **5 full-length timed online MCQ mock tests per billing cycle** + instant detailed results + downloadable Report Cards.

## 3. Content & Auto-Publishing Standards
- **Indian Grounding:** Use Indian English (`en-IN`), ₹ currency, Lakhs/Crores, metric units, and latest NCERT/NTA/UPSC/ICAI syllabi.
- **MDX Study Notes (`content/notes/[category]/[exam]/[subject]/[chapter].mdx`):**
  - Frontmatter: `title`, `exam`, `subject`, `chapterNumber`, `access` (`"free"` for chapters 1–2, `"study_100"` for chapter 3+), `lastUpdated`.
  - Sections: Crisp Revision Notes -> Key Formulas (KaTeX `$ ... $`) -> 5 Solved Examples -> 10 Quick Practice MCQs with step-by-step explanations.
- **Online Timed MCQ Mock Tests (`content/mock-tests/[exam]/[test-slug].json`):**
  - **ALL** tests across ALL boards and exams MUST be 100% online MCQs (4 options) with a strict `durationMinutes` timer.
  - Negative marking rules: `0` for School Boards; `0.25` for SSC/Banking/RRB; `0.33` for UPSC; `1` for JEE/NEET/CUET.
  - Every question object must have `id`, `topic`, `question`, `options` (array of 4), `correctIndex` (0–3), and `explanation`.

## 4. Build Verification
- Always run `npm run build` after generating or modifying files to ensure zero TypeScript, MDX, or JSON errors before finishing.
