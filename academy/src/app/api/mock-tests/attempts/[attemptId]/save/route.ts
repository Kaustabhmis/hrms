import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { findMockTestBySlug } from "@/lib/mock-tests";
import { sanitizeAnswers, type AnswerMap } from "@/lib/exam-engine";
import { SUBMIT_GRACE_SECONDS } from "@/lib/attempts";

export const dynamic = "force-dynamic";

/** Autosaves the candidate's answers. Accepted only while the attempt is open. */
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
  if (attempt.status !== "in_progress") return NextResponse.json({ error: "already_submitted" }, { status: 409 });

  const expiresMs = Date.parse(attempt.expires_at);
  if (Date.now() > expiresMs + SUBMIT_GRACE_SECONDS * 1000) {
    return NextResponse.json({ error: "time_over" }, { status: 409 });
  }

  const test = findMockTestBySlug(attempt.test_slug);
  if (!test) return NextResponse.json({ error: "test_missing" }, { status: 404 });

  let body: { answers?: unknown };
  try {
    body = (await request.json()) as { answers?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const merged = sanitizeAnswers(test, body.answers, (attempt.answers_json ?? {}) as AnswerMap);
  const { error } = await supabase
    .from("test_attempts")
    .update({ answers_json: merged })
    .eq("id", attempt.id)
    .eq("status", "in_progress");

  if (error) return NextResponse.json({ error: "save_failed" }, { status: 500 });
  return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
}
