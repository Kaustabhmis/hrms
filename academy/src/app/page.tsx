import Link from "next/link";
import { ArrowRight, Sparkles, GraduationCap, Timer, FileText } from "lucide-react";
import { CATEGORIES, EXAMS } from "@/data/exams";
import { ExamExplorer } from "@/components/ExamExplorer";
import { Pricing } from "@/components/Pricing";
import { Hero3D } from "@/components/Hero3D";

export default function HomePage() {
  const subjectCount = new Set(EXAMS.flatMap((e) => e.subjects)).size;

  return (
    <>
      <section className="bg-aurora relative overflow-hidden">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-70" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-2 lg:gap-6 lg:pb-24 lg:pt-24">
          <div className="text-center lg:text-left">
            <p className="glass mx-auto inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold text-indigo-700 lg:mx-0">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Aligned to NCERT, NTA, UPSC and ICAI syllabi
            </p>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.05] tracking-tight text-slate-900 sm:text-6xl lg:text-[4.25rem]">
              Study smarter for every board and exam, <span className="text-gradient">then prove it</span> in timed mocks.
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg text-slate-600 lg:mx-0">
              {EXAMS.length} boards and competitive exams, {subjectCount} subjects, formula-rich notes with LaTeX maths and chemistry, and NTA-style timed online mock tests with instant Report Cards.
            </p>
            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
              <Link href="/signup" className="btn-premium inline-flex items-center gap-2 rounded-xl px-6 py-3.5 text-sm font-semibold text-white">
                Start free <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link href="/#pricing" className="glass inline-flex items-center gap-2 rounded-xl px-6 py-3.5 text-sm font-semibold text-slate-800 transition hover:-translate-y-0.5">
                See pricing
              </Link>
            </div>
            <dl className="mt-10 grid grid-cols-3 gap-4 text-left">
              <div><dt className="text-xs uppercase tracking-wider text-slate-500">Exams</dt><dd className="text-2xl font-extrabold text-slate-900">{EXAMS.length}+</dd></div>
              <div><dt className="text-xs uppercase tracking-wider text-slate-500">Subjects</dt><dd className="text-2xl font-extrabold text-slate-900">{subjectCount}+</dd></div>
              <div><dt className="text-xs uppercase tracking-wider text-slate-500">Mock tests</dt><dd className="text-2xl font-extrabold text-slate-900">Timed</dd></div>
            </dl>
          </div>
          <Hero3D />
        </div>
      </section>

      <section className="bg-white py-14 sm:py-16" id="explore">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Find your exam</h2>
            <p className="mt-3 text-slate-600">Search by exam, board or subject, or browse by category.</p>
          </div>
          <ExamExplorer />
        </div>
      </section>

      <section className="bg-slate-50 py-14">
        <div className="mx-auto grid max-w-6xl gap-5 px-4 sm:grid-cols-3 sm:px-6">
          {[
            { icon: GraduationCap, title: "Solved notes", body: "Formulas and five solved examples in every chapter." },
            { icon: FileText, title: "Practice quizzes", body: "Ten interactive questions after each chapter, with full explanations." },
            { icon: Timer, title: "Timed mocks", body: "An exam-day interface with a live timer, palette and instant Report Card." },
          ].map(({ icon: Icon, title, body }) => (
            <div key={title} className="glass-card rounded-2xl p-6">
              <span className="btn-premium inline-flex h-11 w-11 items-center justify-center rounded-xl text-white">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 text-lg font-bold text-slate-900">{title}</h3>
              <p className="mt-2 text-sm text-slate-600">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <Pricing />

      <section className="bg-slate-50 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-extrabold tracking-tight text-slate-900">Six families of exams, one account</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CATEGORIES.map((c) => (
              <Link key={c.slug} href="/#explore" className="glass-card rounded-2xl p-5">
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
