import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

export type Access = "free" | "study_100";

export interface ChapterFrontmatter {
  title: string;
  exam: string;
  subject: string;
  chapterNumber: number;
  access: Access;
  lastUpdated: string;
}

export interface ChapterMeta extends ChapterFrontmatter {
  category: string;
  examSlug: string;
  subjectSlug: string;
  chapterSlug: string;
}

export interface QuizQuestion {
  id: string;
  topic: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
}

const CONTENT_ROOT = path.join(process.cwd(), "content");
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

function notesDir(category: string, exam: string, subject: string): string {
  return path.join(CONTENT_ROOT, "notes", category, exam, subject);
}

function readChapterFile(file: string, meta: Pick<ChapterMeta, "category" | "examSlug" | "subjectSlug" | "chapterSlug">): { meta: ChapterMeta; body: string } {
  const raw = fs.readFileSync(file, "utf8");
  const parsed = matter(raw);
  const data = parsed.data as Partial<ChapterFrontmatter> & { lastUpdated?: unknown };
  const chapterMeta: ChapterMeta = {
    title: String(data.title ?? meta.chapterSlug),
    exam: String(data.exam ?? meta.examSlug),
    subject: String(data.subject ?? meta.subjectSlug),
    chapterNumber: Number(data.chapterNumber ?? 0),
    access: data.access === "study_100" ? "study_100" : "free",
    lastUpdated: String(data.lastUpdated ?? ""),
    ...meta,
  };
  return { meta: chapterMeta, body: parsed.content };
}

/** All chapters in a subject, ordered by chapter number. */
export function listChapters(category: string, exam: string, subject: string): ChapterMeta[] {
  if (![category, exam, subject].every(isValidSlug)) return [];
  const dir = notesDir(category, exam, subject);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".mdx"))
    .map((f) => {
      const chapterSlug = f.replace(/\.mdx$/, "");
      return readChapterFile(path.join(dir, f), {
        category,
        examSlug: exam,
        subjectSlug: subject,
        chapterSlug,
      }).meta;
    })
    .sort((a, b) => a.chapterNumber - b.chapterNumber);
}

/** One chapter with its MDX body (frontmatter removed). Returns null if it does not exist. */
export function getChapter(category: string, exam: string, subject: string, chapter: string): { meta: ChapterMeta; body: string } | null {
  if (![category, exam, subject, chapter].every(isValidSlug)) return null;
  const file = path.join(notesDir(category, exam, subject), `${chapter}.mdx`);
  if (!fs.existsSync(file)) return null;
  return readChapterFile(file, { category, examSlug: exam, subjectSlug: subject, chapterSlug: chapter });
}

/** The interactive practice quiz stored beside a chapter as `[chapter].quiz.json`. */
export function getChapterQuiz(category: string, exam: string, subject: string, chapter: string): QuizQuestion[] {
  if (![category, exam, subject, chapter].every(isValidSlug)) return [];
  const file = path.join(notesDir(category, exam, subject), `${chapter}.quiz.json`);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")) as QuizQuestion[];
}

/**
 * The free preview for a locked chapter: roughly the first `ratio` of the body,
 * cut at a blank line that is outside any display-math block ($$...$$) or code fence,
 * so the preview always renders as valid MDX.
 */
export function previewBody(body: string, ratio = 0.25): string {
  const target = Math.floor(body.length * ratio);
  let cut = -1;
  let from = target;
  while (from < body.length) {
    const idx = body.indexOf("\n\n", from);
    if (idx === -1) break;
    const before = body.slice(0, idx);
    const displayMathOpen = (before.match(/\$\$/g) ?? []).length % 2 === 1;
    const fenceOpen = (before.match(/^```/gm) ?? []).length % 2 === 1;
    if (!displayMathOpen && !fenceOpen) {
      cut = idx;
      break;
    }
    from = idx + 2;
  }
  if (cut === -1) {
    // No safe boundary after the target: fall back to the last safe boundary before it.
    let back = body.lastIndexOf("\n\n", target);
    while (back > 0) {
      const before = body.slice(0, back);
      const displayMathOpen = (before.match(/\$\$/g) ?? []).length % 2 === 1;
      const fenceOpen = (before.match(/^```/gm) ?? []).length % 2 === 1;
      if (!displayMathOpen && !fenceOpen) return body.slice(0, back).trimEnd();
      back = body.lastIndexOf("\n\n", back - 1);
    }
    return "";
  }
  return body.slice(0, cut).trimEnd();
}

/** Every subject folder that exists for an exam, with its chapter count. */
export function countChaptersBySubject(category: string, exam: string, subjects: { slug: string }[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const s of subjects) {
    result[s.slug] = listChapters(category, exam, s.slug).length;
  }
  return result;
}
