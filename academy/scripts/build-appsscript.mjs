// Builds the Google Apps Script edition: appsscript/index.html and appsscript/Content.gs.
// Run from academy/: npm run build:appsscript
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import { CATEGORIES, EXAMS, slugify } from "../src/data/exams.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const out = path.resolve(root, "..", "appsscript");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

// --- Markdown to HTML. Maths stays as <code class="language-math">, and the browser renders it with KaTeX.
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const toHtml = (n) => {
  if (n.type === "root") return n.children.map(toHtml).join("");
  if (n.type === "text") return esc(n.value);
  if (n.type !== "element") return "";
  const cls = n.properties?.className ? ` class="${esc([].concat(n.properties.className).join(" "))}"` : "";
  const href = n.properties?.href ? ` href="${esc(n.properties.href)}"` : "";
  if (["br", "hr"].includes(n.tagName)) return `<${n.tagName}>`;
  const html = `<${n.tagName}${cls}${href}>${n.children.map(toHtml).join("")}</${n.tagName}>`;
  return n.tagName === "table" ? `<div class="tbl">${html}</div>` : html;
};
const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkRehype);
const blocks = (md) => processor.runSync(processor.parse(md)).children.filter((n) => n.type === "element");

// --- Chapters
const chapters = {};
const chapterMeta = [];
const notesRoot = path.join(root, "content", "notes");
for (const file of walk(notesRoot).filter((f) => f.endsWith(".mdx"))) {
  const [, exam, subject, name] = path.relative(notesRoot, file).split(path.sep);
  const key = `${exam}/${subject}/${name.replace(/\.mdx$/, "")}`;
  const { data, content } = matter(fs.readFileSync(file, "utf8"));
  const nodes = blocks(content);
  const html = nodes.map(toHtml).join("\n");
  // Free preview: the first quarter, cut between paragraphs or list items so the HTML stays valid.
  const limit = html.length * 0.25;
  let preview = "";
  for (const n of nodes) {
    if (preview.length >= limit) break;
    if (n.tagName !== "ul" && n.tagName !== "ol") { preview += toHtml(n); continue; }
    preview += `<${n.tagName}>`;
    for (const li of n.children.filter((c) => c.type === "element")) { if (preview.length >= limit) break; preview += toHtml(li); }
    preview += `</${n.tagName}>`;
  }
  const quizFile = file.replace(/\.mdx$/, ".quiz.json");
  const quiz = JSON.parse(fs.readFileSync(quizFile, "utf8")).map(({ question, options, correctIndex, explanation }) => ({ question, options, correctIndex, explanation }));
  chapters[key] = { access: data.access, html, preview, quiz };
  chapterMeta.push({ key, exam, subject, subjectName: data.subject, title: data.title, number: data.chapterNumber, access: data.access, updated: data.lastUpdated });
}
chapterMeta.sort((a, b) => a.exam.localeCompare(b.exam) || a.subject.localeCompare(b.subject) || a.number - b.number);

// --- Mock tests
const tests = {};
const testMeta = [];
const mockRoot = path.join(root, "content", "mock-tests");
const known = new Set(chapterMeta.map((c) => c.key));
for (const file of walk(mockRoot).filter((f) => f.endsWith(".json"))) {
  const t = JSON.parse(fs.readFileSync(file, "utf8"));
  const exam = path.basename(path.dirname(file));
  const topicLinks = {};
  for (const [topic, href] of Object.entries(t.topicLinks ?? {})) {
    const key = href.split("/").slice(3).join("/");
    if (known.has(key)) topicLinks[topic] = `#/notes/${key}`;
  }
  tests[t.slug] = { exam, examName: t.examName, title: t.title, durationMinutes: t.durationMinutes, marksPerQuestion: t.marksPerQuestion, negativeMarks: t.negativeMarks, isSample: t.isSample === true, topicLinks, questions: t.questions.map(({ topic, question, options, correctIndex, explanation }) => ({ topic, question, options, correctIndex, explanation })) };
  testMeta.push({ slug: t.slug, exam, examName: t.examName, title: t.title, description: t.description, minutes: t.durationMinutes, marks: t.marksPerQuestion, negative: t.negativeMarks, count: t.questions.length, isSample: t.isSample === true });
}
testMeta.sort((a, b) => a.examName.localeCompare(b.examName) || a.title.localeCompare(b.title));
const samples = testMeta.filter((t) => t.isSample);
if (samples.length !== 1) throw new Error(`Expected exactly one free sample test, found ${samples.length}.`);

// --- Server content (holds the answer keys and paid chapters)
const exams = Object.fromEntries(EXAMS.map((e) => [e.slug, 1]));
const js = (v) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const code = fs.readFileSync(path.join(out, "Code.gs"), "utf8");
const prices = Function(`${code.match(/var PRICES_ = \{[\s\S]*?\n\};/)[0]} return PRICES_;`)();
let gs = "/** Generated by academy/scripts/build-appsscript.mjs. Do not edit by hand.\n *  Holds paid chapters and answer keys, so it stays on the server. */\nvar contentCache_ = null;\nfunction CONTENT_() {\n  if (contentCache_) return contentCache_;\n  var c = { exams: " + js(exams) + ", chapters: {}, tests: {} };\n";
for (const [k, v] of Object.entries(chapters)) gs += `  c.chapters[${js(k)}] = ${js(v)};\n`;
for (const [k, v] of Object.entries(tests)) gs += `  c.tests[${js(k)}] = ${js(v)};\n`;
gs += "  contentCache_ = c;\n  return c;\n}\n";
fs.writeFileSync(path.join(out, "Content.gs"), gs);

// --- Page (public data only)
const data = { categories: CATEGORIES.map(({ slug, name }) => ({ slug, name })), exams: EXAMS.map((e) => ({ slug: e.slug, name: e.name, fullName: e.fullName, category: e.category, description: e.description, subjects: e.subjects.map((name) => ({ name, slug: slugify(name) })) })), chapters: chapterMeta, tests: testMeta, prices, sample: samples[0].slug };
const css = fs.readFileSync(path.join(here, "appsscript", "styles.css"), "utf8");
const app = fs.readFileSync(path.join(here, "appsscript", "app.js"), "utf8");
if (/<\/script/i.test(app) || /`/.test(app)) throw new Error("app.js must not contain </script or template literals: Apps Script can mangle them.");
const html = `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BISCS Academy: notes and timed mock tests for Indian exams</title>
<meta name="description" content="Revision notes, practice quizzes and timed online mock tests for CBSE, state boards, NEET, JEE, CUET, UPSC, SSC, banking, railways and CA.">
<script>
/* Hosting this page on Netlify or anywhere outside Google?
   Paste your Apps Script web app URL (it ends in /exec) between the quotes. */
window.BISCS_API_URL = '';
</script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
<script src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
<style>
${css}</style>
</head>
<body>
<header class="top"><div class="wrap"><a class="logo" href="#/">BISCS <b>Academy</b></a><nav id="nav" aria-label="Main"></nav></div></header>
<main id="app"></main>
<footer><div class="wrap">BISCS Academy. Prices are in Indian Rupees.</div></footer>
<script>window.BISCS_DATA = ${js(data).replace(/</g, "\\u003c")};</script>
<script>
${app}</script>
</body>
</html>
`;
fs.writeFileSync(path.join(out, "index.html"), html);
const kb = (f) => Math.round(fs.statSync(path.join(out, f)).size / 1024) + " KB";
console.log(`Built ${chapterMeta.length} chapters, ${testMeta.length} mock tests, ${EXAMS.length} exams. index.html ${kb("index.html")}, Content.gs ${kb("Content.gs")}`);
for (const [k, c] of Object.entries(chapters)) if (c.access !== "free") console.log("  preview", Math.round((c.preview.length / c.html.length) * 100) + "%", k);
