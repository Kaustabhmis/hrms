import Link from "next/link";
import { Crown, Lock, Check } from "lucide-react";

interface PaywallProps {
  signedIn: boolean;
  nextPath: string;
}

/** Upgrade card shown after the free preview of a locked chapter. Server-rendered. */
export function Paywall({ signedIn, nextPath }: PaywallProps) {
  const subscribeHref = (plan: "study_100" | "premium_300") =>
    signedIn
      ? `/subscribe?plan=${plan}`
      : `/login?next=${encodeURIComponent(`/subscribe?plan=${plan}`)}`;

  return (
    <section className="print-break-avoid mt-10 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-amber-50 p-6 shadow-sm sm:p-8">
      <div className="flex items-start gap-3">
        <span className="mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Continue reading this chapter</h2>
          <p className="mt-1 text-sm text-slate-600">
            You&apos;ve read the free preview. Unlock the full chapter, formula sheet, solved examples and practice quiz.
          </p>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Study Plan</p>
          <p className="mt-1 text-3xl font-extrabold text-slate-900">
            ₹100<span className="text-base font-medium text-slate-500">/month</span>
          </p>
          <ul className="mt-4 space-y-2 text-sm text-slate-700">
            {["All study notes on every board and exam", "Formulas and solved examples", "Chapter practice quizzes"].map((item) => (
              <li key={item} className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
          <Link
            href={subscribeHref("study_100")}
            className="mt-5 inline-flex justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            Start Study Plan
          </Link>
        </div>

        <div className="relative flex flex-col rounded-xl border-2 border-amber-400 bg-white p-5">
          <span className="absolute -top-3 right-4 rounded-full bg-amber-400 px-3 py-0.5 text-xs font-bold text-slate-900">Best value</span>
          <p className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide text-amber-700">
            <Crown className="h-4 w-4" aria-hidden="true" /> Premium Plan
          </p>
          <p className="mt-1 text-3xl font-extrabold text-slate-900">
            ₹300<span className="text-base font-medium text-slate-500">/month</span>
          </p>
          <ul className="mt-4 space-y-2 text-sm text-slate-700">
            {[
              "Everything in Study Plan",
              "5 full-length timed online mock tests every month",
              "Instant results with topic-wise Report Cards",
            ].map((item) => (
              <li key={item} className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
          <Link
            href={subscribeHref("premium_300")}
            className="mt-5 inline-flex justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700"
          >
            Go Premium
          </Link>
        </div>
      </div>

      <p className="mt-5 text-center text-xs text-slate-500">
        {signedIn ? (
          <>
            Already subscribed? <Link href="/dashboard" className="font-medium text-indigo-600 underline">Check your plan</Link>
            {" · "}
            <Link href={nextPath} className="font-medium text-indigo-600 underline">Refresh this page</Link>
          </>
        ) : (
          <>
            New here? <Link href={`/signup?next=${encodeURIComponent(nextPath)}`} className="font-medium text-indigo-600 underline">Create a free account</Link> to keep your progress.
          </>
        )}
      </p>
    </section>
  );
}
