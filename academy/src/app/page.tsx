import Link from "next/link";
import { Sparkles, GraduationCap, Timer, FileText } from "lucide-react";
import { CATEGORIES, EXAMS } from "@/data/exams";
import { ExamExplorer } from "@/components/ExamExplorer";
import { Pricing } from "@/components/Pricing";

export default function HomePage() {
  const subjectCount = new Set(EXAMS.flatMap((e) => e.subjects)).size;

  return (
    <>
      <section className="relative overflow-hidden bg-gradient-to-b from-indigo-50 via-white to-white">
        <div className="mx-auto max-w-7xl px-4 pb-14 pt-16 text-center sm:px-6 sm:pt-24">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-white px-4 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Aligned to NCERT, NTA, UPSC and ICAI syllabi
          </p>
          <h1 className="mx-auto mt-6 max-w-4xl text-4xl font-extrabold tracking-tight text-slate-900 sm:text-6xl">
            Crack every board and exam with <span className="text-indigo-600">notes</span> that teach and <span className="text-indigo-600">mocks</span> that test
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600">
            {EXAMS.length} boards and competitive exams, {subjectCount} subjects, formula-rich study notes with LaTeX maths and chemistry, and NTA-style timed online mock tests with instant Report Cards.
          </p>

          <div className="mt-10" id="explore">
            <ExamExplorer />
          </div>

          <div className="mx-auto mt-12 grid max-w-3xl grid-cols-3 gap-4 text-left text-sm text-slate-600">
            <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200">
              <GraduationCap className="h-6 w-6 text-indigo-600" aria-hidden="true" />
              <span className="font-semibold text-slate-900">Solved notes</span>
              <span className="text-xs">Formulas and 5 solved examples per chapter</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200">
              <FileText className="h-6 w-6 text-indigo-600" aria-hidden="true" />
              <span className="font-semibold text-slate-900">Practice quizzes</span>
              <span className="text-xs">10 interactive MCQs after every chapter</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-4 text-center shadow-sm ring-1 ring-slate-200">
              <Timer className="h-6 w-6 text-indigo-600" aria-hidden="true" />
              <span className="font-semibold text-slate-900">Timed mocks</span>
              <span className="text-xs">Exam-day CBT interface with a live timer</span>
            </div>
          </div>
        </div>
      </section>

      <Pricing />

      <section className="bg-slate-50 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">Six families of exams, one account</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CATEGORIES.map((c) => (
              <Link key={c.slug} href={`/#explore`} className="rounded-xl bg-white p-5 ring-1 ring-slate-200 transition hover:ring-indigo-300">
                <p className="text-sm font-semibold text-indigo-600">{EXAMS.filter((e) => e.category === c.slug).length} exams</p>
                <h3 className="mt-1 font-bold text-slate-900">{c.name}</h3>
                <p className="mt-1 text-sm text-slate-600">{c.description}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
