"use server";

import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMockTest } from "@/lib/mock-tests";

/**
 * Starts a timed mock test. Entitlement, credit deduction and the attempt insert all happen inside
 * the start_mock_test() Postgres function, in one transaction. This action only forwards the request.
 */
export async function startMockTest(formData: FormData): Promise<void> {
  const exam = String(formData.get("exam") ?? "");
  const testSlug = String(formData.get("testSlug") ?? "");
  const test = getMockTest(exam, testSlug);
  const backTo = `/mock-tests/${exam}/${testSlug}`;
  if (!test) redirect("/mock-tests");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(backTo)}`);

  let attemptId: string | null = null;
  let errorCode: string | null = null;
  try {
    const { data, error } = await supabase.rpc("start_mock_test", {
      p_test_slug: test.slug,
      p_exam_name: test.examName,
      p_test_title: test.title,
      p_duration_minutes: test.durationMinutes,
      p_is_sample: test.isSample,
    });
    if (error) errorCode = mapStartError(error.message);
    else attemptId = typeof data === "string" ? data : null;
  } catch {
    errorCode = "start_failed";
  }

  if (errorCode || !attemptId) redirect(`${backTo}?error=${errorCode ?? "start_failed"}`);
  redirect(`${backTo}/attempt/${attemptId}`);
}

function mapStartError(message: string): string {
  if (/premium_required/.test(message)) return "premium_required";
  if (/no_credits/.test(message)) return "no_credits";
  if (/not_authenticated/.test(message)) return "not_authenticated";
  return "start_failed";
}
