import fs from "node:fs";
import path from "node:path";
import { isValidSlug } from "@/lib/content";
import type { MockTest } from "@/lib/exam-engine";

export type { MockTest, MockQuestion, PublicQuestion, AnswerMap, AnswerState, ScoreSummary } from "@/lib/exam-engine";

const MOCK_ROOT = path.join(process.cwd(), "content", "mock-tests");

function readTestFile(file: string, exam: string): MockTest {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Omit<MockTest, "exam" | "isSample" | "topicLinks"> & {
    isSample?: boolean;
    topicLinks?: Record<string, string>;
  };
  return {
    ...raw,
    exam,
    isSample: raw.isSample === true,
    topicLinks: raw.topicLinks ?? {},
  };
}

/** Every mock test across all exams, for the directory page. */
export function listMockTests(): MockTest[] {
  if (!fs.existsSync(MOCK_ROOT)) return [];
  const tests: MockTest[] = [];
  for (const exam of fs.readdirSync(MOCK_ROOT)) {
    if (!isValidSlug(exam)) continue;
    const dir = path.join(MOCK_ROOT, exam);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      tests.push(readTestFile(path.join(dir, f), exam));
    }
  }
  return tests.sort((a, b) => a.examName.localeCompare(b.examName) || a.title.localeCompare(b.title));
}

export function getMockTest(exam: string, slug: string): MockTest | null {
  if (!isValidSlug(exam) || !isValidSlug(slug)) return null;
  const file = path.join(MOCK_ROOT, exam, `${slug}.json`);
  if (!fs.existsSync(file)) return null;
  return readTestFile(file, exam);
}

/** Test slugs are unique across exams, so an attempt can be re-scored from its stored slug alone. */
export function findMockTestBySlug(slug: string): MockTest | null {
  return listMockTests().find((t) => t.slug === slug) ?? null;
}
