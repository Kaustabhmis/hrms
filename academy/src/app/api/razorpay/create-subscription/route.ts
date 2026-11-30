import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createRazorpaySubscription, isPaidTier, planIdFor } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Please log in before subscribing." }, { status: 401 });
  }

  let body: { tier?: unknown };
  try {
    body = (await request.json()) as { tier?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!isPaidTier(body.tier)) {
    return NextResponse.json({ error: "Choose the Study Plan or Premium Plan." }, { status: 400 });
  }
  const tier = body.tier;

  const planId = planIdFor(tier);
  const keyId = process.env.RAZORPAY_KEY_ID;
  if (!planId || !keyId) {
    return NextResponse.json({ error: "Payments are not configured yet. Please try again later." }, { status: 503 });
  }

  // Refuse a second subscription to a plan the user already holds.
  const { data: existing } = await supabase
    .from("subscriptions")
    .select("plan_tier, status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing?.status === "active" && existing.plan_tier === tier) {
    return NextResponse.json({ error: "You already have this plan." }, { status: 409 });
  }

  try {
    const subscription = await createRazorpaySubscription({ planId, userId: user.id, tier });
    return NextResponse.json({ subscriptionId: subscription.id, keyId });
  } catch (err) {
    console.error("[razorpay] create-subscription failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "We could not start the payment. Please try again." }, { status: 502 });
  }
}
