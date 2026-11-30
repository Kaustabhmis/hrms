import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Access } from "@/lib/content";

export type PlanTier = "free" | "study_100" | "premium_300";

export interface Entitlement {
  userId: string | null;
  email: string | null;
  /** The tier that is actually in force. A non-active subscription counts as Free. */
  tier: PlanTier;
  rawTier: PlanTier;
  status: "active" | "past_due" | "cancelled" | null;
  mockTestsRemaining: number;
  periodEnd: string | null;
}

const ANONYMOUS: Entitlement = {
  userId: null,
  email: null,
  tier: "free",
  rawTier: "free",
  status: null,
  mockTestsRemaining: 0,
  periodEnd: null,
};

/** Reads the signed-in user's plan. Uses the user's own session, so RLS limits the result to their row. */
export async function getEntitlement(): Promise<Entitlement> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return ANONYMOUS;

  const { data: sub } = await supabase
    .from("subscriptions")
    .select("plan_tier, status, mock_tests_remaining, current_period_end")
    .eq("user_id", user.id)
    .maybeSingle();

  const rawTier = (sub?.plan_tier ?? "free") as PlanTier;
  const status = (sub?.status ?? null) as Entitlement["status"];
  const tier: PlanTier = status === "active" ? rawTier : "free";

  return {
    userId: user.id,
    email: user.email ?? null,
    tier,
    rawTier,
    status,
    mockTestsRemaining: sub?.mock_tests_remaining ?? 0,
    periodEnd: sub?.current_period_end ?? null,
  };
}

/** Whether a plan may read notes marked with the given access level. */
export function canReadNotes(tier: PlanTier, access: Access): boolean {
  if (access === "free") return true;
  return tier === "study_100" || tier === "premium_300";
}

export function tierLabel(tier: PlanTier): string {
  switch (tier) {
    case "study_100":
      return "Study Plan (₹100/month)";
    case "premium_300":
      return "Premium Plan (₹300/month)";
    default:
      return "Free";
  }
}
