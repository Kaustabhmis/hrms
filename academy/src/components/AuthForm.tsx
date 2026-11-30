"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { CircleCheck, CircleExclamationPoint, KeyRound, Mail, LoaderCircle } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { EXAMS } from "@/data/exams";

type Mode = "login" | "signup";
type Method = "password" | "magic";

export function AuthForm({ mode, nextPath }: { mode: Mode; nextPath: string }) {
  const router = useRouter();
  const [method, setMethod] = useState<Method>("password");
  const [fullName, setFullName] = useState("");
  const [targetExam, setTargetExam] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const isSignup = mode === "signup";
  const callbackUrl = (next: string) =>
    `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();

      if (method === "magic") {
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email,
          options: {
            emailRedirectTo: callbackUrl(nextPath),
            shouldCreateUser: isSignup,
            data: isSignup ? { full_name: fullName.trim(), target_exam: targetExam || null } : undefined,
          },
        });
        if (otpError) throw otpError;
        setInfo("We've emailed you a secure sign-in link. Open it on this device to continue.");
        return;
      }

      if (isSignup) {
        if (password.length < 8) throw new Error("Use at least 8 characters for your password.");
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: callbackUrl(nextPath),
            data: { full_name: fullName.trim(), target_exam: targetExam || null },
          },
        });
        if (signUpError) throw signUpError;
        if (data.session) {
          router.push(nextPath);
          router.refresh();
        } else {
          setInfo("Account created. Check your inbox to confirm your email, then log in.");
        }
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) throw signInError;
      router.push(nextPath);
      router.refresh();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{isSignup ? "Create your free account" : "Welcome back"}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {isSignup ? "Track your progress, save mock-test attempts and download Report Cards." : "Log in to continue where you left off."}
        </p>

        <div className="mt-6 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-sm font-semibold" role="tablist" aria-label="Sign-in method">
          <button
            type="button"
            role="tab"
            aria-selected={method === "password"}
            onClick={() => setMethod("password")}
            className={`inline-flex items-center justify-center gap-2 rounded-md py-2 transition ${method === "password" ? "bg-white text-slate-900 shadow" : "text-slate-600"}`}
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" /> Email & password
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={method === "magic"}
            onClick={() => setMethod("magic")}
            className={`inline-flex items-center justify-center gap-2 rounded-md py-2 transition ${method === "magic" ? "bg-white text-slate-900 shadow" : "text-slate-600"}`}
          >
            <Mail className="h-4 w-4" aria-hidden="true" /> Magic link
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
          {isSignup && (
            <>
              <div>
                <label htmlFor="full-name" className="block text-sm font-medium text-slate-700">Full name</label>
                <input
                  id="full-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
                />
              </div>
              <div>
                <label htmlFor="target-exam" className="block text-sm font-medium text-slate-700">Target exam (optional)</label>
                <select
                  id="target-exam"
                  value={targetExam}
                  onChange={(e) => setTargetExam(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
                >
                  <option value="">Choose later</option>
                  {EXAMS.map((exam) => (
                    <option key={exam.slug} value={exam.slug}>
                      {exam.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-700">Email</label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
            />
          </div>

          {method === "password" && (
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">Password</label>
              <input
                id="password"
                type="password"
                required
                minLength={isSignup ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSignup ? "new-password" : "current-password"}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
              />
              {isSignup && <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>}
            </div>
          )}

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
              <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}
          {info && (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {info}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {method === "magic" ? "Email me a sign-in link" : isSignup ? "Create account" : "Log in"}
          </button>
        </form>
      </div>

      <p className="mt-6 text-center text-sm text-slate-600">
        {isSignup ? (
          <>Already have an account? <Link href={`/login?next=${encodeURIComponent(nextPath)}`} className="font-semibold text-indigo-600">Log in</Link></>
        ) : (
          <>New to BISCS Academy? <Link href={`/signup?next=${encodeURIComponent(nextPath)}`} className="font-semibold text-indigo-600">Create a free account</Link></>
        )}
      </p>
    </div>
  );
}

function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : "Something went wrong. Please try again.";
  if (/invalid login credentials/i.test(message)) return "Email or password is incorrect.";
  if (/email not confirmed/i.test(message)) return "Please confirm your email first. Check your inbox for the link.";
  if (/rate limit/i.test(message)) return "Too many attempts. Wait a minute and try again.";
  return message;
}
