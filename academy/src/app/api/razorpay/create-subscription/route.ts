import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createRazorpaySubscription, isBillingInterval, isPaidTier, planIdFor } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Please log in before subscribing." }, { status: 401 });
  }

  let body: { tier?: unknown; billing?: unknown };
  try {
    body = (await request.json()) as { tier?: unknown; billing?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!isPaidTier(body.tier)) {
    return NextResponse.json({ error: "Choose the Study Plan or Premium Plan." }, { status: 400 });
  }
  // Billing defaults to monthly when omitted, so older clients keep working.
  const billing = body.billing === undefined ? "monthly" : body.billing;
  if (!isBillingInterval(billing)) {
    return NextResponse.json({ error: "Choose monthly or yearly billing." }, { status: 400 });
  }
  const tier = body.tier;

  const planId = planIdFor(tier, billing);
  const keyId = process.env.RAZORPAY_KEY_ID;
  if (!planId || !keyId) {
    return NextResponse.json({ error: "This plan is not available yet. Please try again later." }, { status: 503 });
  }

  // One active paid subscription at a time (monthly and yearly count as the same). Switching needs the current one cancelled first.
  const { data: existing } = await supabase
    .from("subscriptions")
    .select("plan_tier, billing_interval, status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing?.status === "active" && existing.plan_tier !== "free") {
    const same = existing.plan_tier === tier;
    return NextResponse.json(
      { error: same ? "You already have this plan." : "You already have an active paid plan. Cancel it before choosing another." },
      { status: 409 },
    );
  }

  try {
    const subscription = await createRazorpaySubscription({ planId, userId: user.id, tier, billing });
    return NextResponse.json({ subscriptionId: subscription.id, keyId });
  } catch (err) {
    console.error("[razorpay] create-subscription failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "We could not start the payment. Please try again." }, { status: 502 });
  }
}
