import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { findMockTestBySlug } from "@/lib/mock-tests";
import { sanitizeAnswers, type AnswerMap } from "@/lib/exam-engine";
import { finalizeAttempt, SUBMIT_GRACE_SECONDS } from "@/lib/attempts";

export const dynamic = "force-dynamic";

/**
 * Submits an attempt and scores it on the server. Answers sent with the submit are accepted only
 * inside the grace window; after it, the last autosaved answers are scored as they are.
 */
export async function POST(request: Request, { params }: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "not_authenticated" }, { status: 401 });

  const { data: attempt } = await supabase
    .from("test_attempts")
    .select("id, test_slug, status, expires_at, answers_json")
    .eq("id", attemptId)
    .maybeSingle();
  if (!attempt) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const reportUrl = `/dashboard/report-card/${attempt.id}`;
  if (attempt.status === "completed") return NextResponse.json({ ok: true, reportUrl });

  let submitted: unknown = undefined;
  try {
    const body = (await request.json()) as { answers?: unknown };
    const withinGrace = Date.now() <= Date.parse(attempt.expires_at) + SUBMIT_GRACE_SECONDS * 1000;
    const test = findMockTestBySlug(attempt.test_slug);
    if (withinGrace && body.answers && test) {
      submitted = sanitizeAnswers(test, body.answers, (attempt.answers_json ?? {}) as AnswerMap);
    }
  } catch {
    submitted = undefined;
  }

  try {
    const outcome = await finalizeAttempt(attempt.id, user.id, submitted);
    if (outcome === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ ok: true, reportUrl });
  } catch (err) {
    console.error("[attempts] finalize failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "submit_failed" }, { status: 500 });
  }
}
