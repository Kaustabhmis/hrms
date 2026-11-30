import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Clock, Crown, FileText, GraduationCap, Sparkles, Timer } from "lucide-react";
import { getEntitlement, tierLabel } from "@/lib/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PREMIUM_MOCK_CREDITS } from "@/lib/razorpay";
import { EXAMS } from "@/data/exams";
import { requestTimeMs } from "@/lib/clock";
import { findMockTestBySlug } from "@/lib/mock-tests";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: { payment?: string } }) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/dashboard");

  const [{ data: profile }, ent, { data: attempts }] = await Promise.all([
    supabase.from("profiles").select("full_name, target_exam").eq("id", user.id).maybeSingle(),
    getEntitlement(),
    supabase
      .from("test_attempts")
      .select("id, test_slug, test_title, exam_name, status, started_at, completed_at, expires_at, score, max_score, accuracy_pct, time_taken_sec")
      .order("started_at", { ascending: false })
      .limit(50),
  ]);

  const completed = (attempts ?? []).filter((a) => a.status === "completed");
  const open = (attempts ?? []).filter((a) => a.status === "in_progress" && Date.parse(a.expires_at) > requestTimeMs());
  const targetName = EXAMS.find((e) => e.slug === profile?.target_exam)?.name;
  const isPremium = ent.tier === "premium_300";
  const quota = ent.mockTestsQuota || PREMIUM_MOCK_CREDITS.monthly;
  const periodWord = ent.billing === "yearly" ? "this year" : "this month";
  const creditPct = Math.round((ent.mockTestsRemaining / quota) * 100);
  const processing = searchParams.payment === "processing" && ent.tier === "free";

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Student dashboard</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">Hi {profile?.full_name || "there"} 👋</h1>
        <p className="mt-1 text-slate-600">
          {targetName ? `Target exam: ${targetName}` : "Pick a target exam from the home page to focus your study."}
        </p>
      </header>

      {processing && (
        <p role="status" className="mt-6 flex items-start gap-2 rounded-lg bg-indigo-50 p-4 text-sm text-indigo-900">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Payment received. Your plan activates as soon as Razorpay confirms it, usually within a minute. Refresh this page if it has not changed.
        </p>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 lg:col-span-1" aria-labelledby="plan-heading">
          <h2 id="plan-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Subscription</h2>
          <p className="mt-2 flex items-center gap-2 text-xl font-bold text-slate-900">
            {isPremium && <Crown className="h-5 w-5 text-amber-500" aria-hidden="true" />}
            {tierLabel(ent.tier, ent.billing)}
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {ent.tier === "free"
              ? ent.rawTier !== "free" && ent.status
                ? `Your ${tierLabel(ent.rawTier)} is ${ent.status === "past_due" ? "paused because a payment failed" : "no longer active"}.`
                : "Chapters 1–2 of every subject and one sample mock test."
              : ent.periodEnd
                ? `Renews on ${new Date(ent.periodEnd).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
                : "Active"}
          </p>
          {ent.tier !== "premium_300" && (
            <Link href="/#pricing" className="mt-5 inline-flex rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
              {ent.tier === "study_100" ? "Upgrade to Premium" : "Compare plans"}
            </Link>
          )}
        </section>

        <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 lg:col-span-2" aria-labelledby="credits-heading">
          <h2 id="credits-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Mock-test credits this month</h2>
          {isPremium ? (
            <>
              <p className="mt-2 text-3xl font-extrabold text-slate-900">
                {ent.mockTestsRemaining} / {quota}{" "}
                <span className="text-lg font-semibold text-slate-600">tests left {periodWord}</span>
              </p>
              <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={quota} aria-valuenow={ent.mockTestsRemaining} aria-label="Mock-test credits remaining">
                <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-amber-400 transition-all" style={{ width: `${creditPct}%` }} />
              </div>
              <Link href="/mock-tests" className="mt-5 inline-flex text-sm font-semibold text-indigo-600 hover:underline">Browse mock tests →</Link>
            </>
          ) : (
            <>
              <p className="mt-2 text-lg font-semibold text-slate-900">Mock tests are a Premium feature</p>
              <p className="mt-1 text-sm text-slate-600">Premium includes {PREMIUM_MOCK_CREDITS.monthly} full-length timed mock tests every month, or {PREMIUM_MOCK_CREDITS.yearly} across the year on annual billing, with instant Report Cards.</p>
              <Link href="/subscribe?plan=premium_300" className="mt-5 inline-flex rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Go Premium — ₹300/month</Link>
            </>
          )}
        </section>
      </div>

      {open.length > 0 && (
        <section className="mt-8 rounded-2xl bg-amber-50 p-6 ring-1 ring-amber-200" aria-labelledby="open-heading">
          <h2 id="open-heading" className="flex items-center gap-2 font-bold text-amber-900"><Timer className="h-5 w-5" aria-hidden="true" /> Test in progress</h2>
          <ul className="mt-3 space-y-2">
            {open.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
                <span>{a.test_title}</span>
                <ResumeLink href={resumeHref(a.test_slug, a.id)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10" aria-labelledby="reports-heading">
        <h2 id="reports-heading" className="flex items-center gap-2 text-xl font-bold text-slate-900"><FileText className="h-5 w-5 text-indigo-600" aria-hidden="true" /> Past Report Cards</h2>
        {completed.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
            <GraduationCap className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-3 font-semibold text-slate-900">No mock tests taken yet</p>
            <p className="mt-1 text-sm">Your Report Cards appear here after each submitted test.</p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Test</th>
                  <th scope="col" className="px-4 py-3">Date</th>
                  <th scope="col" className="px-4 py-3">Score</th>
                  <th scope="col" className="px-4 py-3">Accuracy</th>
                  <th scope="col" className="px-4 py-3">Time</th>
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {completed.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{a.test_title}<span className="block text-xs font-normal text-slate-500">{a.exam_name}</span></td>
                    <td className="px-4 py-3 text-slate-600">{a.completed_at ? new Date(a.completed_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{a.score ?? 0} / {a.max_score ?? 0}</td>
                    <td className="px-4 py-3 text-slate-600">{a.accuracy_pct ?? 0}%</td>
                    <td className="px-4 py-3 text-slate-600"><span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{Math.floor((a.time_taken_sec ?? 0) / 60)} min</span></td>
                    <td className="px-4 py-3 text-right"><Link href={`/dashboard/report-card/${a.id}`} className="font-semibold text-indigo-600 hover:underline">View Report Card</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function ResumeLink({ href }: { href: string }) {
  return <Link href={href} className="font-semibold underline">Resume</Link>;
}

function resumeHref(testSlug: string, attemptId: string): string {
  const test = findMockTestBySlug(testSlug);
  return test ? `/mock-tests/${test.exam}/${test.slug}/attempt/${attemptId}` : "/mock-tests";
}
