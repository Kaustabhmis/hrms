import { createHmac, timingSafeEqual } from "node:crypto";

export type PaidTier = "study_100" | "premium_300";

export const PAID_TIERS: PaidTier[] = ["study_100", "premium_300"];

export const TIER_PRICE_INR: Record<PaidTier, number> = {
  study_100: 100,
  premium_300: 300,
};

/** Mock-test credits granted at the start of every paid billing cycle. */
export const PREMIUM_MOCK_CREDITS = 5;

export function planIdFor(tier: PaidTier): string | undefined {
  return tier === "study_100" ? process.env.RAZORPAY_PLAN_STUDY_100 : process.env.RAZORPAY_PLAN_PREMIUM_300;
}

/** Maps a Razorpay plan id back to our tier. Unknown plans return null and are ignored. */
export function tierForPlanId(planId: string | undefined | null): PaidTier | null {
  if (!planId) return null;
  if (planId === process.env.RAZORPAY_PLAN_STUDY_100) return "study_100";
  if (planId === process.env.RAZORPAY_PLAN_PREMIUM_300) return "premium_300";
  return null;
}

export function isPaidTier(value: unknown): value is PaidTier {
  return typeof value === "string" && (PAID_TIERS as string[]).includes(value);
}

/** Creates a recurring subscription through the Razorpay Subscriptions API. Server only. */
export async function createRazorpaySubscription(args: { planId: string; userId: string; tier: PaidTier }): Promise<{ id: string }> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new Error("Razorpay keys are not configured.");
  }
  const response = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
    },
    body: JSON.stringify({
      plan_id: args.planId,
      total_count: 120,
      quantity: 1,
      customer_notify: 1,
      notes: { user_id: args.userId, plan_tier: args.tier },
    }),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Razorpay rejected the subscription request (HTTP ${response.status}).`);
  }
  return (await response.json()) as { id: string };
}

/** Verifies the X-Razorpay-Signature header: HMAC-SHA256 of the raw body, constant-time compare. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string | undefined): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
