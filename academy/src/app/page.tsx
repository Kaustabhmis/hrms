import Link from "next/link";
import { Check, Crown, Sparkles, GraduationCap, Timer, FileText } from "lucide-react";
import { CATEGORIES, EXAMS } from "@/data/exams";
import { ExamExplorer } from "@/components/ExamExplorer";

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

      <section id="pricing" className="scroll-mt-20 bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Simple, transparent pricing</h2>
            <p className="mt-3 text-slate-600">Start free. Upgrade when you need the full syllabus or mock tests. Cancel any time from your Razorpay mandate.</p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-3">
            <PriceCard
              name="Free"
              price="₹0"
              period="forever"
              tagline="Try the academy"
              features={[
                "Chapters 1–2 of every subject",
                "1 global sample timed MCQ test",
                "Chapter practice quizzes for free chapters",
              ]}
              cta="Start free"
              href="/signup"
            />
            <PriceCard
              name="Study Plan"
              price="₹100"
              period="per month"
              tagline="Full syllabus for every board and exam"
              features={[
                "Unlimited access to all study notes",
                "Formula sheets and solved examples",
                "Chapter practice quizzes for every chapter",
                "No mock tests on this plan",
              ]}
              cta="Start Study Plan"
              href="/subscribe?plan=study_100"
            />
            <PriceCard
              highlighted
              name="Premium Plan"
              price="₹300"
              period="per month"
              tagline="Everything plus exam-day practice"
              features={[
                "Everything in Study Plan",
                "5 full-length timed online mock tests every month",
                "Instant detailed results and topic-wise analysis",
                "Downloadable, printable Report Cards",
              ]}
              cta="Go Premium"
              href="/subscribe?plan=premium_300"
            />
          </div>
          <p className="mt-8 text-center text-xs text-slate-500">
            Subscriptions renew monthly via Razorpay. Mock-test credits reset at the start of each paid billing cycle.
          </p>
        </div>
      </section>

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

function PriceCard(props: {
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: string[];
  cta: string;
  href: string;
  highlighted?: boolean;
}) {
  const { name, price, period, tagline, features, cta, href, highlighted } = props;
  return (
    <div
      className={`relative flex flex-col rounded-2xl p-8 ${highlighted ? "border-2 border-indigo-600 bg-slate-900 text-white shadow-2xl lg:-my-4" : "border border-slate-200 bg-white text-slate-900 shadow-sm"}`}
    >
      {highlighted && (
        <span className="absolute -top-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-amber-400 px-3 py-1 text-xs font-bold text-slate-900">
          <Crown className="h-3.5 w-3.5" aria-hidden="true" /> Most complete
        </span>
      )}
      <h3 className={`text-lg font-bold ${highlighted ? "text-amber-300" : "text-indigo-600"}`}>{name}</h3>
      <p className={`mt-1 text-sm ${highlighted ? "text-slate-300" : "text-slate-500"}`}>{tagline}</p>
      <p className="mt-6 flex items-baseline gap-1">
        <span className="text-5xl font-extrabold tracking-tight">{price}</span>
        <span className={`text-sm ${highlighted ? "text-slate-300" : "text-slate-500"}`}>{period}</span>
      </p>
      <ul className="mt-6 flex-1 space-y-3 text-sm">
        {features.map((f) => (
          <li key={f} className="flex gap-2">
            <Check className={`mt-0.5 h-4 w-4 shrink-0 ${highlighted ? "text-amber-300" : "text-emerald-600"}`} aria-hidden="true" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Link
        href={href}
        className={`mt-8 inline-flex justify-center rounded-lg px-5 py-3 text-sm font-semibold transition ${highlighted ? "bg-amber-400 text-slate-900 hover:bg-amber-300" : "bg-indigo-600 text-white hover:bg-indigo-700"}`}
      >
        {cta}
      </Link>
    </div>
  );
}
