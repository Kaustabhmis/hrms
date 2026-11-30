import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, Crown } from "lucide-react";
import { getEntitlement, tierLabel } from "@/lib/access";
import { isPaidTier, TIER_PRICE_INR, type PaidTier, PREMIUM_MOCK_CREDITS } from "@/lib/razorpay";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SubscribeButton } from "@/components/SubscribeButton";

export const metadata: Metadata = { title: "Subscribe" };
export const dynamic = "force-dynamic";

const FEATURES: Record<PaidTier, string[]> = {
  study_100: ["All study notes on every board and exam", "Formula sheets and solved examples", "Chapter practice quizzes"],
  premium_300: [
    "Everything in Study Plan",
    `${PREMIUM_MOCK_CREDITS} full-length timed online mock tests every month`,
    "Instant results and downloadable Report Cards",
  ],
};

export default async function SubscribePage({ searchParams }: { searchParams: { plan?: string } }) {
  const plan = searchParams.plan;
  if (!isPaidTier(plan)) redirect("/#pricing");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/subscribe?plan=${plan}`)}`);

  const [{ data: profile }, ent] = await Promise.all([
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    getEntitlement(),
  ]);

  const alreadyOnPlan = ent.tier === plan;
  const isPremium = plan === "premium_300";

  return (
    <div className="mx-auto max-w-xl px-4 py-12 sm:py-16">
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Subscription</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-900">
          {isPremium && <Crown className="h-6 w-6 text-amber-500" aria-hidden="true" />}
          {tierLabel(plan)}
        </h1>
        <p className="mt-2 text-4xl font-extrabold text-slate-900">
          ₹{TIER_PRICE_INR[plan]}
          <span className="text-base font-medium text-slate-500"> / month</span>
        </p>

        <ul className="mt-6 space-y-2 text-sm text-slate-700">
          {FEATURES[plan].map((f) => (
            <li key={f} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              {f}
            </li>
          ))}
        </ul>

        <div className="mt-8 border-t border-slate-200 pt-6">
          {alreadyOnPlan ? (
            <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
              You already have an active {tierLabel(plan)}. <Link href="/dashboard" className="font-semibold underline">Go to your dashboard</Link>.
            </p>
          ) : (
            <>
              <SubscribeButton tier={plan} email={user.email ?? ""} name={profile?.full_name ?? ""} />
              <p className="mt-4 text-center text-xs text-slate-500">
                Billed monthly in INR through Razorpay. Cancel any time from your Razorpay mandate. Access starts once Razorpay confirms the first payment.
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
