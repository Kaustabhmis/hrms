// Validates every content file against the rules in CLAUDE.md §3 before a build.
// Run automatically by `npm run build` (prebuild). Exits non-zero on any error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const warnings = [];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_NEGATIVE = new Set([0, 0.25, 0.33, 1]);
const ACCESS = new Set(["free", "study_100"]);
const CATEGORIES = new Set([
  "school-boards",
  "engineering-medical",
  "cuet-management-law",
  "design-hospitality-agriculture",
  "govt-defence-psu",
  "commerce-professional",
]);

function walk(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const rel = (file) => path.relative(root, file);

// --- Study notes -----------------------------------------------------------
const notesRoot = path.join(root, "content", "notes");
const mdxFiles = walk(notesRoot, (f) => f.endsWith(".mdx"));
for (const file of mdxFiles) {
  const segments = path.relative(notesRoot, file).split(path.sep);
  if (segments.length !== 4) {
    errors.push(`${rel(file)}: expected content/notes/[category]/[exam]/[subject]/[chapter].mdx`);
    continue;
  }
  const [category, exam, subject, file0] = segments;
  const chapterSlug = file0.replace(/\.mdx$/, "");
  if (!CATEGORIES.has(category)) errors.push(`${rel(file)}: unknown category "${category}"`);
  for (const [label, value] of [["exam", exam], ["subject", subject], ["chapter", chapterSlug]]) {
    if (!SLUG.test(value)) errors.push(`${rel(file)}: ${label} folder/file "${value}" must be lowercase-hyphenated`);
  }

  const { data, content } = matter(fs.readFileSync(file, "utf8"));
  for (const key of ["title", "exam", "subject", "chapterNumber", "access", "lastUpdated"]) {
    if (data[key] === undefined || data[key] === "") errors.push(`${rel(file)}: frontmatter "${key}" is missing`);
  }
  if (data.access && !ACCESS.has(data.access)) errors.push(`${rel(file)}: access must be "free" or "study_100"`);
  if (typeof data.chapterNumber === "number") {
    const expected = data.chapterNumber <= 2 ? "free" : "study_100";
    if (data.access && data.access !== expected) {
      errors.push(`${rel(file)}: chapter ${data.chapterNumber} must be access "${expected}" (CLAUDE.md §3)`);
    }
  }
  if (content.trim().length < 500) warnings.push(`${rel(file)}: body is unusually short (${content.trim().length} chars)`);
  const delimiters = (content.match(/\$\$/g) ?? []).length;
  if (delimiters % 2 !== 0) errors.push(`${rel(file)}: unbalanced $$ display-maths delimiters`);

  const quizFile = file.replace(/\.mdx$/, ".quiz.json");
  if (!fs.existsSync(quizFile)) {
    warnings.push(`${rel(file)}: no practice quiz (${path.basename(quizFile)})`);
  } else {
    validateQuestions(quizFile, { expected: 10 });
  }
}

// --- Mock tests --------------------------------------------------------------
const mockRoot = path.join(root, "content", "mock-tests");
const seenSlugs = new Map();
for (const file of walk(mockRoot, (f) => f.endsWith(".json"))) {
  const segments = path.relative(mockRoot, file).split(path.sep);
  if (segments.length !== 2) {
    errors.push(`${rel(file)}: expected content/mock-tests/[exam]/[test-slug].json`);
    continue;
  }
  const exam = segments[0];
  if (!SLUG.test(exam)) errors.push(`${rel(file)}: exam folder must be lowercase-hyphenated`);

  let test;
  try {
    test = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    errors.push(`${rel(file)}: invalid JSON (${err.message})`);
    continue;
  }
  for (const key of ["slug", "examName", "title", "description", "durationMinutes", "marksPerQuestion", "negativeMarks", "questions"]) {
    if (test[key] === undefined) errors.push(`${rel(file)}: missing "${key}"`);
  }
  if (test.slug !== path.basename(file, ".json")) errors.push(`${rel(file)}: "slug" must match the file name`);
  if (seenSlugs.has(test.slug)) errors.push(`${rel(file)}: duplicate slug "${test.slug}" (also in ${seenSlugs.get(test.slug)})`);
  seenSlugs.set(test.slug, rel(file));
  if (typeof test.durationMinutes !== "number" || test.durationMinutes < 1) errors.push(`${rel(file)}: durationMinutes must be a positive number`);
  if (!ALLOWED_NEGATIVE.has(test.negativeMarks)) {
    errors.push(`${rel(file)}: negativeMarks ${test.negativeMarks} not allowed; use 0, 0.25, 0.33 or 1 (CLAUDE.md §3)`);
  }
  if (test.isSample !== undefined && typeof test.isSample !== "boolean") errors.push(`${rel(file)}: isSample must be boolean`);
  validateQuestions(file, { expected: null, data: test.questions, topicLinks: test.topicLinks ?? {} });
}

function validateQuestions(file, { expected, data, topicLinks }) {
  const warnedTopics = new Set();
  let questions = data;
  if (!questions) {
    try {
      questions = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      errors.push(`${rel(file)}: invalid JSON (${err.message})`);
      return;
    }
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    errors.push(`${rel(file)}: must contain a non-empty list of questions`);
    return;
  }
  if (expected !== null && questions.length !== expected) {
    errors.push(`${rel(file)}: expected ${expected} questions, found ${questions.length}`);
  }
  const ids = new Set();
  questions.forEach((q, i) => {
    const where = `${rel(file)} question ${i + 1}`;
    for (const key of ["id", "topic", "question", "options", "correctIndex", "explanation"]) {
      if (q[key] === undefined || q[key] === "") errors.push(`${where}: missing "${key}"`);
    }
    if (ids.has(q.id)) errors.push(`${where}: duplicate id "${q.id}"`);
    ids.add(q.id);
    if (!Array.isArray(q.options) || q.options.length !== 4) errors.push(`${where}: options must contain exactly 4 entries`);
    if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) errors.push(`${where}: correctIndex must be 0–3`);
    if (topicLinks && q.topic && Object.keys(topicLinks).length > 0 && !(q.topic in topicLinks) && !warnedTopics.has(q.topic)) {
      warnedTopics.add(q.topic);
      warnings.push(`${rel(file)}: topic "${q.topic}" has no topicLinks entry; its Report Card link goes to the exam page`);
    }
  });
}

// --- Queue -------------------------------------------------------------------
const queuePath = path.join(root, "scripts", "curriculum-queue.json");
if (fs.existsSync(queuePath)) {
  try {
    const queue = JSON.parse(fs.readFileSync(queuePath, "utf8"));
    if (!Array.isArray(queue.items)) errors.push("scripts/curriculum-queue.json: must have an items array");
    const statuses = new Set(["pending", "in_progress", "published", "failed"]);
    for (const item of queue.items ?? []) {
      if (!statuses.has(item.status)) errors.push(`curriculum-queue ${item.id}: invalid status "${item.status}"`);
      if (!["notes", "mock-test"].includes(item.kind)) errors.push(`curriculum-queue ${item.id}: kind must be "notes" or "mock-test"`);
    }
  } catch (err) {
    errors.push(`scripts/curriculum-queue.json: invalid JSON (${err.message})`);
  }
}

for (const w of warnings) console.warn(`warn  ${w}`);
if (errors.length > 0) {
  for (const e of errors) console.error(`error ${e}`);
  console.error(`\nContent validation failed with ${errors.length} error(s).`);
  process.exit(1);
}
console.log(`Content OK: ${mdxFiles.length} chapter(s), ${seenSlugs.size} mock test(s), ${warnings.length} warning(s).`);
