import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { findMockTestBySlug } from "@/lib/mock-tests";
import { sanitizeAnswers, scoreAttempt, type AnswerMap } from "@/lib/exam-engine";

/** Grace period after the timer ends during which a final save or submit is still accepted. */
export const SUBMIT_GRACE_SECONDS = 60;

interface AttemptRow {
  id: string;
  user_id: string;
  test_slug: string;
  started_at: string;
  expires_at: string;
  status: "in_progress" | "completed";
  answers_json: AnswerMap | null;
}

/**
 * Scores an attempt and marks it completed. Uses the service role because the timer may have
 * run out long before the candidate returns, and the RLS write window has closed by then.
 * Only the owning user's attempt is touched. The server, not the browser, decides the score.
 */
export async function finalizeAttempt(attemptId: string, userId: string, submittedAnswers?: unknown): Promise<"completed" | "not_found"> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("test_attempts")
    .select("id, user_id, test_slug, started_at, expires_at, status, answers_json")
    .eq("id", attemptId)
    .eq("user_id", userId)
    .maybeSingle<AttemptRow>();
  if (error) throw error;
  if (!data) return "not_found";
  if (data.status === "completed") return "completed";

  const test = findMockTestBySlug(data.test_slug);
  if (!test) throw new Error(`Mock test ${data.test_slug} no longer exists.`);

  const now = Date.now();
  const startedMs = Date.parse(data.started_at);
  const expiresMs = Date.parse(data.expires_at);
  const endMs = Math.min(now, expiresMs);
  const elapsedSec = Math.max(0, Math.round((endMs - startedMs) / 1000));

  const answers = sanitizeAnswers(test, submittedAnswers ?? data.answers_json ?? {}, data.answers_json ?? {});
  const result = scoreAttempt(test, answers);

  const { error: updateError } = await admin
    .from("test_attempts")
    .update({
      status: "completed",
      completed_at: new Date(endMs).toISOString(),
      answers_json: answers,
      score: result.score,
      max_score: result.maxScore,
      accuracy_pct: result.accuracyPct,
      time_taken_sec: Math.min(elapsedSec, test.durationMinutes * 60),
      topic_breakdown_json: result.topicBreakdown,
    })
    .eq("id", attemptId)
    .eq("status", "in_progress");
  if (updateError) throw updateError;
  return "completed";
}
