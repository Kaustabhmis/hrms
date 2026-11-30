import { createHmac, timingSafeEqual } from "node:crypto";

export type PaidTier = "study_100" | "premium_300";
export type BillingInterval = "monthly" | "yearly";

export const PAID_TIERS: PaidTier[] = ["study_100", "premium_300"];
export const BILLING_INTERVALS: BillingInterval[] = ["monthly", "yearly"];

/** Price per billing cycle in INR. */
export const TIER_PRICE_INR: Record<PaidTier, Record<BillingInterval, number>> = {
  study_100: { monthly: 100, yearly: 999 },
  premium_300: { monthly: 300, yearly: 2999 },
};

/** Mock-test credits granted at the start of each paid cycle (5 a month, 60 a year). */
export const PREMIUM_MOCK_CREDITS: Record<BillingInterval, number> = {
  monthly: 5,
  yearly: 60,
};

export function mockCreditsFor(tier: PaidTier, billing: BillingInterval): number {
  return tier === "premium_300" ? PREMIUM_MOCK_CREDITS[billing] : 0;
}

/** Razorpay plan id from the environment. Yearly plans use the *_YEARLY variables. */
export function planIdFor(tier: PaidTier, billing: BillingInterval): string | undefined {
  const key = tier === "study_100" ? "RAZORPAY_PLAN_STUDY_100" : "RAZORPAY_PLAN_PREMIUM_300";
  return process.env[billing === "yearly" ? `${key}_YEARLY` : key];
}

/** Maps a Razorpay plan id back to our tier and billing interval. Unknown plans return null. */
export function planFromId(planId: string | undefined | null): { tier: PaidTier; billing: BillingInterval } | null {
  if (!planId) return null;
  for (const tier of PAID_TIERS) {
    for (const billing of BILLING_INTERVALS) {
      if (planIdFor(tier, billing) === planId) return { tier, billing };
    }
  }
  return null;
}

export function isPaidTier(value: unknown): value is PaidTier {
  return typeof value === "string" && (PAID_TIERS as string[]).includes(value);
}

export function isBillingInterval(value: unknown): value is BillingInterval {
  return typeof value === "string" && (BILLING_INTERVALS as string[]).includes(value);
}

/**
 * Creates a recurring subscription through the Razorpay Subscriptions API. Server only.
 * total_count is the number of billing cycles: 120 months (10 years) or 10 years of annual cycles.
 */
export async function createRazorpaySubscription(args: { planId: string; userId: string; tier: PaidTier; billing: BillingInterval }): Promise<{ id: string }> {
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
      total_count: args.billing === "yearly" ? 10 : 120,
      quantity: 1,
      customer_notify: 1,
      notes: { user_id: args.userId, plan_tier: args.tier, billing_interval: args.billing },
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
