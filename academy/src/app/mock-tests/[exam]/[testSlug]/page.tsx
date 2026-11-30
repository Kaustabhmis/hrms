import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleExclamationPoint, Crown, Clock, Target, Timer } from "lucide-react";
import { getMockTest } from "@/lib/mock-tests";
import { getEntitlement, tierLabel } from "@/lib/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { startMockTest } from "../../actions";
import { markingLabel } from "@/data/exams";
import { PREMIUM_MOCK_CREDITS } from "@/lib/razorpay";
import { SUBMIT_GRACE_SECONDS } from "@/lib/attempts";
import { requestTimeMs } from "@/lib/clock";

export const dynamic = "force-dynamic";

interface Params {
  exam: string;
  testSlug: string;
}

const ERROR_TEXT: Record<string, string> = {
  premium_required: "This test is part of the Premium Plan.",
  no_credits: "You have used all 5 mock tests for this billing cycle. Credits reset when your next payment is confirmed.",
  start_failed: "We could not start the test. Please try again.",
  not_authenticated: "Please log in to start a test.",
};

export async function generateMetadata({ params: paramsP }: { params: Promise<Params> }): Promise<Metadata> {
  const params = await paramsP;
  const test = getMockTest(params.exam, params.testSlug);
  return test ? { title: `${test.title} — ${test.examName}` } : { title: "Mock test not found" };
}

export default async function MockTestStartPage({ params: paramsP, searchParams: searchParamsP }: { params: Promise<Params>; searchParams: Promise<{ error?: string }> }) {
  const params = await paramsP;
  const searchParams = await searchParamsP;
  const test = getMockTest(params.exam, params.testSlug);
  if (!test) notFound();

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const here = `/mock-tests/${test.exam}/${test.slug}`;

  const ent = await getEntitlement();

  // Resume an open attempt instead of starting (and charging) a new one.
  let openAttemptId: string | null = null;
  let priorAttempts = 0;
  if (user) {
    const { data: attempts } = await supabase
      .from("test_attempts")
      .select("id, status, expires_at, started_at")
      .eq("test_slug", test.slug)
      .order("started_at", { ascending: false });
    priorAttempts = attempts?.length ?? 0;
    const open = attempts?.find((a) => a.status === "in_progress" && Date.parse(a.expires_at) > requestTimeMs());
    openAttemptId = open?.id ?? null;
  }

  const freeSampleAvailable = test.isSample && priorAttempts === 0;
  const canStartWithCredit = ent.tier === "premium_300" && ent.mockTestsRemaining > 0;
  const errorText = searchParams.error ? ERROR_TEXT[searchParams.error] ?? ERROR_TEXT.start_failed : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li><Link href="/mock-tests" className="hover:text-indigo-600">Mock tests</Link></li>
          <li aria-hidden="true">/</li>
          <li className="font-medium text-slate-800">{test.examName}</li>
        </ol>
      </nav>

      <header className="mt-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">{test.examName}</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">{test.title}</h1>
        <p className="mt-3 text-slate-600">{test.description}</p>
      </header>

      <dl className="mt-8 grid gap-4 sm:grid-cols-3">
        <Stat icon={<Clock className="h-5 w-5" aria-hidden="true" />} label="Duration" value={`${test.durationMinutes} minutes`} />
        <Stat icon={<Target className="h-5 w-5" aria-hidden="true" />} label="Questions" value={`${test.questions.length} MCQs (4 options)`} />
        <Stat icon={<Timer className="h-5 w-5" aria-hidden="true" />} label="Marking" value={`+${test.marksPerQuestion} · ${markingLabel(test.negativeMarks)}`} />
      </dl>

      <section className="mt-8 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-lg font-bold text-slate-900">Before you begin</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
          <li>The timer starts the moment you press Start Test and cannot be paused. Refreshing the page does not reset it.</li>
          <li>When the timer reaches 00:00 your test is submitted automatically.</li>
          <li>Each Start Test uses one mock-test credit. Resuming an open attempt does not.</li>
          <li>Results include your score, accuracy, topic-wise analysis and a question-by-question answer key.</li>
          {test.negativeMarks > 0 && <li>Wrong answers deduct {test.negativeMarks} mark{test.negativeMarks === 1 ? "" : "s"}. Skipped questions do not.</li>}
          <li>Submit within {SUBMIT_GRACE_SECONDS} seconds after the timer ends if your connection is slow; later answers are not accepted.</li>
        </ul>
      </section>

      {errorText && (
        <p role="alert" className="mt-6 flex items-start gap-2 rounded-lg bg-rose-50 p-4 text-sm text-rose-800">
          <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {errorText}
        </p>
      )}

      <section className="mt-8" aria-label="Start">
        {!user ? (
          <div className="rounded-xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
            <p className="font-semibold text-slate-900">Log in to take this test</p>
            <p className="mt-1 text-sm text-slate-600">Your attempts and Report Cards are saved to your account.</p>
            <div className="mt-5 flex flex-col justify-center gap-3 sm:flex-row">
              <Link href={`/login?next=${encodeURIComponent(here)}`} className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">Log in</Link>
              <Link href={`/signup?next=${encodeURIComponent(here)}`} className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Create free account</Link>
            </div>
          </div>
        ) : openAttemptId ? (
          <div className="rounded-xl bg-indigo-50 p-6 ring-1 ring-indigo-200">
            <p className="font-semibold text-indigo-900">You have an attempt in progress</p>
            <p className="mt-1 text-sm text-indigo-800">Resume it now. The timer keeps running from when you started.</p>
            <Link href={`${here}/attempt/${openAttemptId}`} className="mt-4 inline-flex rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">Resume test</Link>
          </div>
        ) : freeSampleAvailable || canStartWithCredit ? (
          <form action={startMockTest} className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <input type="hidden" name="exam" value={test.exam} />
            <input type="hidden" name="testSlug" value={test.slug} />
            <p className="text-sm text-slate-600">
              {freeSampleAvailable
                ? "This is your free sample test. It does not use a credit."
                : `Mock-test credits left this cycle: ${ent.mockTestsRemaining} of ${PREMIUM_MOCK_CREDITS}.`}
            </p>
            <button type="submit" className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-6 py-3 text-base font-semibold text-white shadow hover:bg-emerald-700 sm:w-auto">
              Start Test
            </button>
          </form>
        ) : ent.tier === "premium_300" ? (
          <div className="rounded-xl bg-amber-50 p-6 ring-1 ring-amber-200">
            <p className="font-semibold text-amber-900">No mock-test credits left this cycle</p>
            <p className="mt-1 text-sm text-amber-800">You have used all {PREMIUM_MOCK_CREDITS} tests in this billing cycle. Your credits renew with your next confirmed payment.</p>
            <Link href="/dashboard" className="mt-4 inline-flex text-sm font-semibold text-amber-900 underline">View your dashboard</Link>
          </div>
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
            <p className="flex items-center gap-2 font-semibold text-amber-900"><Crown className="h-5 w-5" aria-hidden="true" /> Premium members only</p>
            <p className="mt-1 text-sm text-amber-800">
              {test.isSample
                ? "You have already used the free sample test. Upgrade to Premium for 5 full-length mock tests every month."
                : "Mock tests are included in the Premium Plan (₹300/month). Your current plan: " + tierLabel(ent.tier) + "."}
            </p>
            <Link href={`/subscribe?plan=premium_300`} className="mt-4 inline-flex rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">Go Premium — ₹300/month</Link>
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <span className="text-indigo-600">{icon}</span>
      <div>
        <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
        <dd className="text-sm font-semibold text-slate-900">{value}</dd>
      </div>
    </div>
  );
}
