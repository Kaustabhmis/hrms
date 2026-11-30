import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mockCreditsFor, planFromId, verifyWebhookSignature } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

interface RazorpaySubscriptionEntity {
  id: string;
  plan_id: string;
  status?: string;
  current_start?: number | null;
  current_end?: number | null;
  notes?: Record<string, string> | null;
}

interface RazorpayEvent {
  event: string;
  payload?: { subscription?: { entity?: RazorpaySubscriptionEntity } };
}

const toIso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null);

/**
 * Razorpay subscription webhook. The raw body is verified against X-Razorpay-Signature
 * before anything is trusted. The tier and billing interval come from the plan id, not from notes.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");

  if (!verifyWebhookSignature(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  let event: RazorpayEvent;
  try {
    event = JSON.parse(rawBody) as RazorpayEvent;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const sub = event.payload?.subscription?.entity;
  if (!sub?.id) {
    return NextResponse.json({ received: true, ignored: "no subscription entity" });
  }

  const plan = planFromId(sub.plan_id);
  const userId = sub.notes?.user_id;
  if (!userId && event.event !== "subscription.halted" && event.event !== "subscription.cancelled") {
    return NextResponse.json({ received: true, ignored: "no user reference" });
  }

  const admin = createSupabaseAdminClient();
  const periodStart = toIso(sub.current_start);
  const periodEnd = toIso(sub.current_end);

  try {
    switch (event.event) {
      case "subscription.charged": {
        if (!plan || !userId) return NextResponse.json({ received: true, ignored: "unknown plan" });
        // New billing cycle: refill the mock-test quota (60 a year on annual Premium, 5 a month, 0 on Study Plan).
        const quota = mockCreditsFor(plan.tier, plan.billing);
        const { error } = await admin.from("subscriptions").upsert(
          {
            user_id: userId,
            plan_tier: plan.tier,
            billing_interval: plan.billing,
            razorpay_subscription_id: sub.id,
            status: "active",
            current_period_start: periodStart,
            current_period_end: periodEnd,
            mock_tests_quota: quota,
            mock_tests_remaining: quota,
          },
          { onConflict: "user_id" },
        );
        if (error) throw error;
        break;
      }

      case "subscription.activated": {
        if (!plan || !userId) return NextResponse.json({ received: true, ignored: "unknown plan" });
        const { error } = await admin.from("subscriptions").upsert(
          {
            user_id: userId,
            plan_tier: plan.tier,
            billing_interval: plan.billing,
            razorpay_subscription_id: sub.id,
            status: "active",
            current_period_start: periodStart,
            current_period_end: periodEnd,
          },
          { onConflict: "user_id" },
        );
        if (error) throw error;
        break;
      }

      case "subscription.halted": {
        // Razorpay stops retrying: access is suspended until the mandate is fixed.
        const { error } = await admin
          .from("subscriptions")
          .update({ status: "past_due", mock_tests_remaining: 0 })
          .eq("razorpay_subscription_id", sub.id);
        if (error) throw error;
        break;
      }

      case "subscription.cancelled": {
        const { error } = await admin
          .from("subscriptions")
          .update({ status: "cancelled", mock_tests_remaining: 0 })
          .eq("razorpay_subscription_id", sub.id);
        if (error) throw error;
        break;
      }

      default:
        return NextResponse.json({ received: true, ignored: event.event });
    }
  } catch (err) {
    console.error("[razorpay-webhook] failed to apply", event.event, err instanceof Error ? err.message : err);
    // Non-2xx makes Razorpay retry the delivery.
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
