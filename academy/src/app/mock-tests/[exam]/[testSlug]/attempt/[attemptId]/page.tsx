import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { findMockTestBySlug } from "@/lib/mock-tests";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { finalizeAttempt } from "@/lib/attempts";
import { emptyAnswers, sanitizeAnswers, toPublicQuestions, type AnswerMap } from "@/lib/exam-engine";
import { MockTestRunner } from "@/components/MockTestRunner";
import { requestTimeMs } from "@/lib/clock";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mock test in progress", robots: { index: false, follow: false } };

interface Params {
  exam: string;
  testSlug: string;
  attemptId: string;
}

export default async function AttemptPage({ params: paramsP }: { params: Promise<Params> }) {
  const params = await paramsP;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const backTo = `/mock-tests/${params.exam}/${params.testSlug}`;
  if (!user) redirect(`/login?next=${encodeURIComponent(`${backTo}/attempt/${params.attemptId}`)}`);

  const { data: attempt } = await supabase
    .from("test_attempts")
    .select("id, test_slug, test_title, status, started_at, expires_at, answers_json, completed_at")
    .eq("id", params.attemptId)
    .maybeSingle();
  if (!attempt) notFound();

  if (attempt.status === "completed") redirect(`/dashboard/report-card/${attempt.id}`);

  const test = findMockTestBySlug(attempt.test_slug);
  if (!test) notFound();
  if (test.slug !== params.testSlug) notFound();

  // Timer ran out while the candidate was away: score what was saved and show the report.
  if (requestTimeMs() >= Date.parse(attempt.expires_at)) {
    await finalizeAttempt(attempt.id, user.id);
    redirect(`/dashboard/report-card/${attempt.id}`);
  }

  const saved: AnswerMap = sanitizeAnswers(test, attempt.answers_json ?? {}, emptyAnswers(test));
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();

  return (
    <MockTestRunner
      attemptId={attempt.id}
      title={test.title}
      examName={test.examName}
      durationMinutes={test.durationMinutes}
      questions={toPublicQuestions(test)}
      initialAnswers={saved}
      serverNow={new Date().toISOString()}
      expiresAt={attempt.expires_at}
      candidateName={profile?.full_name || user.email || "Candidate"}
    />
  );
}
