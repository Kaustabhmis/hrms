import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, Crown } from "lucide-react";
import { getEntitlement, tierLabel } from "@/lib/access";
import { isBillingInterval, isPaidTier, mockCreditsFor, TIER_PRICE_INR, type BillingInterval, type PaidTier } from "@/lib/razorpay";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SubscribeButton } from "@/components/SubscribeButton";

export const metadata: Metadata = { title: "Subscribe" };
export const dynamic = "force-dynamic";

function featuresFor(plan: PaidTier, billing: BillingInterval): string[] {
  const credits = mockCreditsFor("premium_300", billing);
  const cadence = billing === "yearly" ? `${credits} timed online mock tests across the year (5 a month)` : `${credits} full-length timed online mock tests every month`;
  const base = ["All study notes on every board and exam", "Formula sheets and solved examples", "Chapter practice quizzes"];
  return plan === "premium_300" ? ["Everything in Study Plan", cadence, "Instant results and downloadable Report Cards"] : base;
}

export default async function SubscribePage({ searchParams }: { searchParams: Promise<{ plan?: string; billing?: string }> }) {
  const params = await searchParams;
  const plan = params.plan;
  if (!isPaidTier(plan)) redirect("/#pricing");
  const billing: BillingInterval = isBillingInterval(params.billing) ? params.billing : "monthly";

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/subscribe?plan=${plan}&billing=${billing}`)}`);

  const [{ data: profile }, ent] = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    getEntitlement(),
  ]);

  const alreadyOnPlan = ent.tier === plan && ent.billing === billing;
  const otherPaidPlan = ent.tier !== "free" && !alreadyOnPlan;
  const isPremium = plan === "premium_300";

  return (
    <div className="mx-auto max-w-xl px-4 py-12 sm:py-16">
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Subscription</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-900">
          {isPremium && <Crown className="h-6 w-6 text-amber-500" aria-hidden="true" />}
          {tierLabel(plan, billing)}
        </h1>
        <p className="mt-2 text-4xl font-extrabold text-slate-900">
          ₹{TIER_PRICE_INR[plan][billing].toLocaleString("en-IN")}
          <span className="text-base font-medium text-slate-500"> / {billing === "yearly" ? "year" : "month"}</span>
        </p>
        {billing === "yearly" && (
          <p className="mt-1 text-sm text-emerald-700">About ₹{Math.round(TIER_PRICE_INR[plan].yearly / 12)} a month, billed once a year.</p>
        )}

        <ul className="mt-6 space-y-2 text-sm text-slate-700">
          {featuresFor(plan, billing).map((f) => (
            <li key={f} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              {f}
            </li>
          ))}
        </ul>

        <div className="mt-8 border-t border-slate-200 pt-6">
          {alreadyOnPlan ? (
            <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
              You already have this plan. <Link href="/dashboard" className="font-semibold underline">Go to your dashboard</Link>.
            </p>
          ) : otherPaidPlan ? (
            <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
              You already have an active paid plan ({tierLabel(ent.tier, ent.billing)}). Cancel it from your Razorpay mandate before switching to {tierLabel(plan, billing)}.{" "}
              <Link href="/dashboard" className="font-semibold underline">Back to dashboard</Link>
            </p>
          ) : (
            <>
              <SubscribeButton tier={plan} billing={billing} email={user.email ?? ""} name={profile?.full_name ?? ""} />
              <p className="mt-4 text-center text-xs text-slate-500">
                {billing === "yearly" ? "Billed once a year" : "Billed monthly"} in INR through Razorpay. Cancel any time from your Razorpay mandate. Access starts once Razorpay confirms the first payment.
              </p>
            </>
          )}
        </div>
      </div>
      <p className="mt-6 text-center text-sm text-slate-500">
        <Link href="/#pricing" className="font-medium text-indigo-600">Compare plans</Link>
      </p>
    </div>
  );
}
