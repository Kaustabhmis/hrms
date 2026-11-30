import type { Metadata } from "next";
import Link from "next/link";
import { Clock, Crown, Target, Timer } from "lucide-react";
import { listMockTests } from "@/lib/mock-tests";
import { EXAMS, markingLabel } from "@/data/exams";

export const metadata: Metadata = {
  title: "Timed Mock Tests",
  description: "NTA-style timed online MCQ mock tests across boards and competitive exams.",
};

export default function MockTestsPage({ searchParams }: { searchParams: { exam?: string } }) {
  const all = listMockTests();
  const filter = searchParams.exam;
  const tests = filter ? all.filter((t) => t.exam === filter) : all;
  const groups = new Map<string, typeof tests>();
  for (const t of tests) {
    const list = groups.get(t.exam) ?? [];
    list.push(t);
    groups.set(t.exam, list);
  }
  const examName = (slug: string) => EXAMS.find((e) => e.slug === slug)?.name ?? slug;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <header className="max-w-3xl">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Mock tests</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Timed online mock tests</h1>
        <p className="mt-3 text-slate-600">
          Exam-style MCQs with a strict countdown, a question palette and an instant Report Card. Premium members get 5 full-length mock tests every billing cycle. One sample test is free for everyone.
        </p>
      </header>

      {filter && (
        <p className="mt-6 text-sm text-slate-600">
          Showing tests for <span className="font-semibold">{examName(filter)}</span>.{" "}
          <Link href="/mock-tests" className="font-medium text-indigo-600 underline">Show all tests</Link>
        </p>
      )}

      {tests.length === 0 ? (
        <div className="mt-10 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
          No mock tests are published for this exam yet.
        </div>
      ) : (
        Array.from(groups.entries()).map(([examSlug, list]) => (
          <section key={examSlug} className="mt-12" aria-labelledby={`exam-${examSlug}`}>
            <h2 id={`exam-${examSlug}`} className="text-xl font-bold text-slate-900">{examName(examSlug)}</h2>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {list.map((t) => (
                <Link
                  key={t.slug}
                  href={`/mock-tests/${t.exam}/${t.slug}`}
                  className="group flex flex-col rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-lg font-bold text-slate-900 group-hover:text-indigo-700">{t.title}</h3>
                    {t.isSample ? (
                      <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">Free sample</span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800"><Crown className="h-3 w-3" aria-hidden="true" /> Premium</span>
                    )}
                  </div>
                  <p className="mt-2 flex-1 text-sm text-slate-600">{t.description}</p>
                  <dl className="mt-5 grid grid-cols-3 gap-3 text-sm">
                    <div className="flex items-center gap-1.5 text-slate-700"><Clock className="h-4 w-4 text-indigo-500" aria-hidden="true" /><span><span className="block text-xs text-slate-500">Duration</span>{t.durationMinutes} min</span></div>
                    <div className="flex items-center gap-1.5 text-slate-700"><Target className="h-4 w-4 text-indigo-500" aria-hidden="true" /><span><span className="block text-xs text-slate-500">Questions</span>{t.questions.length}</span></div>
                    <div className="flex items-center gap-1.5 text-slate-700"><Timer className="h-4 w-4 text-indigo-500" aria-hidden="true" /><span><span className="block text-xs text-slate-500">Marking</span>{t.marksPerQuestion} / {markingLabel(t.negativeMarks).replace(" per wrong answer", "")}</span></div>
                  </dl>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
