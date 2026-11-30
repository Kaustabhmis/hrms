import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CircleCheck, CircleX, CircleDashed, TrendingDown, TrendingUp, ArrowLeft } from "lucide-react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { findMockTestBySlug } from "@/lib/mock-tests";
import { emptyAnswers, formatDuration, sanitizeAnswers, scoreAttempt, type AnswerMap } from "@/lib/exam-engine";
import { getExamBySlug, markingLabel } from "@/data/exams";
import { MathText } from "@/components/MathText";
import { PrintButton } from "@/components/PrintButton";
import { requestTimeMs } from "@/lib/clock";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Report Card", robots: { index: false, follow: false } };

interface Params {
  attemptId: string;
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function ReportCardPage({ params: paramsP }: { params: Promise<Params> }) {
  const params = await paramsP;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/dashboard/report-card/${params.attemptId}`)}`);

  const { data: attempt } = await supabase.from("test_attempts").select("*").eq("id", params.attemptId).maybeSingle();
  if (!attempt) notFound();

  const test = findMockTestBySlug(attempt.test_slug);
  if (attempt.status !== "completed") {
    if (test && Date.parse(attempt.expires_at) > requestTimeMs()) {
      redirect(`/mock-tests/${test.exam}/${test.slug}/attempt/${attempt.id}`);
    }
    redirect("/dashboard");
  }
  if (!test) notFound();

  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const answers: AnswerMap = sanitizeAnswers(test, attempt.answers_json ?? {}, emptyAnswers(test));
  const summary = scoreAttempt(test, answers);
  const examDef = getExamBySlug(test.exam);
  const examHref = examDef ? `/exams/${examDef.category}/${examDef.slug}` : "/#explore";
  const studentName = profile?.full_name || user.email || "Student";
  const percentage = test.questions.length > 0 ? Math.round((Math.max(Number(attempt.score ?? 0), 0) / Number(attempt.max_score ?? 1)) * 10000) / 100 : 0;

  const strong = summary.topicBreakdown.filter((t) => t.band === "strong");
  const weak = summary.topicBreakdown.filter((t) => t.band === "weak");
  const moderate = summary.topicBreakdown.filter((t) => t.band === "moderate");
  const linkFor = (topic: string) => test.topicLinks[topic] ?? examHref;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-indigo-600">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to dashboard
        </Link>
        <PrintButton />
      </div>

      <article className="print-card mt-6 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-10">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-indigo-600 pb-6">
          <div>
            <p className="text-sm font-extrabold tracking-tight text-indigo-700">BISCS Academy</p>
            <h1 className="mt-1 text-2xl font-extrabold text-slate-900">Student Report Card</h1>
            <p className="text-sm text-slate-500">Online timed mock test · Auto-evaluated</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <dt className="text-slate-500">Student</dt><dd className="font-semibold text-slate-900">{studentName}</dd>
            <dt className="text-slate-500">Exam</dt><dd className="font-semibold text-slate-900">{test.examName}</dd>
            <dt className="text-slate-500">Test</dt><dd className="font-semibold text-slate-900">{test.title}</dd>
            <dt className="text-slate-500">Test date</dt><dd className="font-semibold text-slate-900">{attempt.completed_at ? dateFmt.format(new Date(attempt.completed_at)) : "—"} IST</dd>
          </dl>
        </header>

        <section className="print-break-avoid mt-8 grid gap-4 sm:grid-cols-4" aria-label="Score summary">
          <Metric label="Total score" value={`${attempt.score ?? 0} / ${attempt.max_score ?? 0}`} tone="indigo" />
          <Metric label="Percentage" value={`${percentage}%`} tone="indigo" />
          <Metric label="Accuracy" value={`${attempt.accuracy_pct ?? 0}%`} sub="of attempted questions" tone="emerald" />
          <Metric label="Time taken" value={formatDuration(attempt.time_taken_sec ?? 0)} sub={`of ${test.durationMinutes} min`} tone="slate" />
        </section>

        <section className="print-break-avoid mt-6 grid grid-cols-3 gap-3 text-center text-sm" aria-label="Attempt breakdown">
          <Count icon={<CircleCheck className="h-5 w-5 text-emerald-600" aria-hidden="true" />} label="Correct" value={summary.correct} />
          <Count icon={<CircleX className="h-5 w-5 text-rose-600" aria-hidden="true" />} label="Wrong" value={summary.wrong} />
          <Count icon={<CircleDashed className="h-5 w-5 text-slate-500" aria-hidden="true" />} label="Skipped" value={summary.skipped} />
        </section>
        <p className="mt-3 text-xs text-slate-500">Marking: +{test.marksPerQuestion} per correct · {markingLabel(test.negativeMarks)} · skipped questions score 0.</p>

        <section className="print-break-avoid mt-10" aria-labelledby="topic-heading">
          <h2 id="topic-heading" className="text-lg font-bold text-slate-900">Topic-wise performance</h2>
          <div className="mt-4 space-y-3">
            {summary.topicBreakdown.map((t) => (
              <div key={t.topic}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-800">{t.topic}</span>
                  <span className="tabular-nums text-slate-600">{t.correct}/{t.total} correct · {t.scorePct}%</span>
                </div>
                <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${t.topic}: ${t.scorePct}% correct`}>
                  <div className={`h-full rounded-full ${t.band === "strong" ? "bg-emerald-500" : t.band === "moderate" ? "bg-amber-400" : "bg-rose-500"}`} style={{ width: `${t.scorePct}%` }} />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div className="rounded-xl bg-emerald-50 p-4">
              <h3 className="flex items-center gap-2 font-semibold text-emerald-900"><TrendingUp className="h-4 w-4" aria-hidden="true" /> Strong Topics</h3>
              {strong.length === 0 ? <p className="mt-2 text-sm text-emerald-800">No topic reached 70% yet. Keep practising.</p> : (
                <ul className="mt-2 space-y-1.5 text-sm">
                  {strong.map((t) => <li key={t.topic}><span className="font-medium text-emerald-900">{t.topic}</span> <span className="text-emerald-700">· {t.scorePct}%</span></li>)}
                </ul>
              )}
            </div>
            <div className="rounded-xl bg-rose-50 p-4">
              <h3 className="flex items-center gap-2 font-semibold text-rose-900"><TrendingDown className="h-4 w-4" aria-hidden="true" /> Weak Topics (Needs Revision)</h3>
              {weak.length === 0 ? <p className="mt-2 text-sm text-rose-800">No weak topics in this test.</p> : (
                <ul className="mt-2 space-y-2 text-sm">
                  {weak.map((t) => (
                    <li key={t.topic} className="flex flex-wrap items-center justify-between gap-2">
                      <span><span className="font-medium text-rose-900">{t.topic}</span> <span className="text-rose-700">· {t.scorePct}%</span></span>
                      <Link href={linkFor(t.topic)} className="no-print font-semibold text-indigo-700 underline underline-offset-2">Revise this chapter →</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {moderate.length > 0 && (
            <p className="mt-4 text-sm text-slate-600">
              Developing: {moderate.map((t) => t.topic).join(", ")}.
            </p>
          )}
        </section>

        <section className="mt-12" aria-labelledby="key-heading">
          <h2 id="key-heading" className="text-lg font-bold text-slate-900">Question-by-question answer key</h2>
          <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2">Q</th>
                  <th scope="col" className="px-3 py-2">Topic</th>
                  <th scope="col" className="px-3 py-2">Your answer</th>
                  <th scope="col" className="px-3 py-2">Correct</th>
                  <th scope="col" className="px-3 py-2">Result</th>
                  <th scope="col" className="px-3 py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.questionResults.map((r, i) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-semibold">{i + 1}</td>
                    <td className="px-3 py-2 text-slate-700">{r.topic}</td>
                    <td className="px-3 py-2 text-slate-700">{r.selected === null ? "—" : String.fromCharCode(65 + r.selected)}</td>
                    <td className="px-3 py-2 font-semibold text-emerald-700">{String.fromCharCode(65 + r.correctIndex)}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.outcome === "correct" ? "bg-emerald-100 text-emerald-800" : r.outcome === "wrong" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-600"}`}>
                        {r.outcome === "correct" ? "Correct" : r.outcome === "wrong" ? "Wrong" : "Skipped"}
                      </span>
                    </td>
                    <td className="px-3 py-2 tabular-nums text-slate-600">{formatDuration(r.timeSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-12" aria-labelledby="explain-heading">
          <h2 id="explain-heading" className="text-lg font-bold text-slate-900">Step-by-step explanations</h2>
          <ol className="mt-4 space-y-5">
            {summary.questionResults.map((r, i) => (
              <li key={r.id} className="print-break-avoid rounded-xl border border-slate-200 p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Question {i + 1} · {r.topic}</p>
                <div className="mt-2 text-slate-900"><MathText text={r.question} /></div>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {r.options.map((opt, oi) => (
                    <li key={oi} className={`${oi === r.correctIndex ? "font-semibold text-emerald-800" : oi === r.selected ? "text-rose-700" : "text-slate-600"}`}>
                      {String.fromCharCode(65 + oi)}. <MathText text={opt} />
                      {oi === r.correctIndex && " ✓"}
                      {oi === r.selected && oi !== r.correctIndex && " (your answer)"}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">
                  <span className="font-semibold text-slate-900">Explanation: </span>
                  <MathText text={r.explanation} />
                </div>
              </li>
            ))}
          </ol>
        </section>

        <footer className="mt-12 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
          This Report Card is generated automatically by BISCS Academy from the answers submitted on {attempt.completed_at ? dateFmt.format(new Date(attempt.completed_at)) : "—"} IST. Reference ID: {attempt.id}
        </footer>
      </article>
    </div>
  );
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: "indigo" | "emerald" | "slate" }) {
  const toneClass = tone === "indigo" ? "bg-indigo-50 text-indigo-900" : tone === "emerald" ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-900";
  return (
    <div className={`rounded-xl p-4 ${toneClass}`}>
      <p className="text-xs font-semibold uppercase tracking-wide opacity-70">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums">{value}</p>
      {sub && <p className="text-xs opacity-70">{sub}</p>}
    </div>
  );
}

function Count({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 p-3">
      {icon}
      <span className="text-slate-600">{label}</span>
      <span className="text-lg font-bold text-slate-900">{value}</span>
    </div>
  );
}
