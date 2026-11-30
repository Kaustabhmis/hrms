"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleExclamationPoint as Warn, Eraser, Flag, Maximize, Send, Timer } from "lucide-react";
import { MathText } from "@/components/MathText";
import {
  formatDuration,
  statusOf,
  type AnswerMap,
  type PublicQuestion,
  type QuestionStatus,
} from "@/lib/exam-engine";

interface RunnerProps {
  attemptId: string;
  title: string;
  examName: string;
  durationMinutes: number;
  questions: PublicQuestion[];
  initialAnswers: AnswerMap;
  /** Server clock at page render, used to correct for a skewed device clock. */
  serverNow: string;
  /** Hard deadline set by the server when the attempt started. */
  expiresAt: string;
  candidateName: string;
}

const OPTION_LABELS = ["A", "B", "C", "D"];

const PALETTE_CLASS: Record<QuestionStatus, string> = {
  not_visited: "bg-slate-200 text-slate-700 hover:bg-slate-300",
  not_answered: "bg-rose-500 text-white hover:bg-rose-600",
  answered: "bg-emerald-500 text-white hover:bg-emerald-600",
  marked: "bg-violet-600 text-white hover:bg-violet-700",
  answered_marked: "bg-violet-600 text-white ring-2 ring-emerald-400 hover:bg-violet-700",
};

export function MockTestRunner(props: RunnerProps) {
  const { attemptId, title, examName, durationMinutes, questions, initialAnswers, serverNow, expiresAt, candidateName } = props;
  const router = useRouter();

  // Offset between the server clock and this device's clock, measured once at load.
  const [offsetMs] = useState(() => Date.parse(serverNow) - Date.now());
  const expiresMs = useMemo(() => Date.parse(expiresAt), [expiresAt]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<AnswerMap>(() => markVisited(initialAnswers, questions[0]?.id));
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<null | "manual" | "auto">(null);
  const [confirming, setConfirming] = useState(false);

  const submittedRef = useRef(false);
  const answersRef = useRef(answers);
  const indexRef = useRef(index);
  answersRef.current = answers;
  indexRef.current = index;

  const total = questions.length;
  const current = questions[index];
  const remainingSec = Math.max(0, Math.ceil((expiresMs - (nowMs + offsetMs)) / 1000));

  // Clock: refresh the displayed time twice a second.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  // Time spent on the question on screen, counted per second.
  useEffect(() => {
    const id = window.setInterval(() => {
      setAnswers((prev) => {
        const q = questions[indexRef.current];
        if (!q || !prev[q.id]) return prev;
        return { ...prev, [q.id]: { ...prev[q.id], timeSec: prev[q.id].timeSec + 1 } };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [questions]);

  // Warn before accidental navigation while the attempt is open.
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (submittedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  async function persist(snapshot: AnswerMap = answersRef.current): Promise<boolean> {
    setSaveState("saving");
    try {
      const response = await fetch(`/api/mock-tests/attempts/${attemptId}/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: snapshot }),
        keepalive: true,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        if (payload.error === "time_over" || payload.error === "already_submitted") {
          await submit("auto");
          return false;
        }
        throw new Error(payload.error ?? "save_failed");
      }
      setSaveState("saved");
      setError(null);
      return true;
    } catch {
      setSaveState("error");
      setError("Your last answer could not be saved. Check your connection; it will be sent with the next action.");
      return false;
    }
  }

  async function submit(kind: "manual" | "auto") {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setConfirming(false);
    setSubmitting(kind);
    try {
      const response = await fetch(`/api/mock-tests/attempts/${attemptId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: answersRef.current }),
      });
      const payload = (await response.json().catch(() => ({}))) as { reportUrl?: string; error?: string };
      if (!response.ok || !payload.reportUrl) throw new Error(payload.error ?? "submit_failed");
      router.replace(payload.reportUrl);
      router.refresh();
    } catch {
      submittedRef.current = false;
      setSubmitting(null);
      setError("Submission failed. Your answers are saved. Press Submit Test to try again.");
    }
  }

  // Timer hit zero: submit automatically, exactly once.
  useEffect(() => {
    if (remainingSec === 0 && !submittedRef.current) {
      void submit("auto");
    }
    // submit is stable enough for this single trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remainingSec]);

  function selectOption(optionIndex: number) {
    if (!current) return;
    setAnswers((prev) => ({ ...prev, [current.id]: { ...prev[current.id], selected: optionIndex, visited: true } }));
  }

  function goTo(next: number) {
    const target = Math.min(Math.max(next, 0), total - 1);
    setIndex(target);
    // Visiting a question marks it visited (grey -> red until answered).
    setAnswers((prev) => markVisited(prev, questions[target]?.id));
  }

  async function saveAndNext() {
    await persist();
    goTo(index + 1);
  }

  async function markAndNext() {
    const next: AnswerMap = { ...answersRef.current, [current.id]: { ...answersRef.current[current.id], marked: true, visited: true } };
    setAnswers(next);
    await persist(next);
    goTo(index + 1);
  }

  async function clearResponse() {
    const next: AnswerMap = { ...answersRef.current, [current.id]: { ...answersRef.current[current.id], selected: null, visited: true } };
    setAnswers(next);
    await persist(next);
  }

  const counts = useMemo(() => {
    const c = { answered: 0, notAnswered: 0, marked: 0, notVisited: 0 };
    for (const q of questions) {
      const s = statusOf(answers[q.id]);
      if (s === "answered" || s === "answered_marked") c.answered++;
      if (s === "not_answered") c.notAnswered++;
      if (s === "marked" || s === "answered_marked") c.marked++;
      if (s === "not_visited") c.notVisited++;
    }
    return c;
  }, [answers, questions]);

  const timeWarning = remainingSec <= 300;
  const selected = current ? answers[current.id]?.selected ?? null : null;

  if (!current) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-slate-100 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-6">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold uppercase tracking-wide text-indigo-600">{examName}</p>
          <h1 className="truncate text-base font-bold sm:text-lg">{title}</h1>
          <p className="text-xs text-slate-500">
            {candidateName} · {durationMinutes} min · {total} questions
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}
            className="hidden items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:inline-flex"
          >
            <Maximize className="h-3.5 w-3.5" aria-hidden="true" /> Full screen
          </button>
          <div
            role="timer"
            aria-live="off"
            aria-label={`Time remaining ${formatDuration(remainingSec)}`}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 font-mono text-xl font-bold tabular-nums ${timeWarning ? "bg-rose-600 text-white" : "bg-slate-900 text-white"}`}
          >
            <Timer className="h-5 w-5" aria-hidden="true" />
            {formatDuration(remainingSec)}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:flex-row lg:overflow-hidden sm:p-6">
        <section className="flex min-h-0 flex-1 flex-col rounded-2xl bg-white p-5 shadow-sm sm:p-8 lg:overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <p className="text-sm font-semibold text-slate-700">
              Question {index + 1} <span className="text-slate-400">of {total}</span>
            </p>
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">{current.topic}</span>
          </div>

          <div className="mt-5 text-lg leading-relaxed text-slate-900">
            <MathText text={current.question} />
          </div>

          <div role="radiogroup" aria-label="Answer options" className="mt-6 space-y-3">
            {current.options.map((option, i) => {
              const checked = selected === i;
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => selectOption(i)}
                  className={`flex w-full items-start gap-3 rounded-xl border-2 px-4 py-3 text-left transition ${checked ? "border-indigo-600 bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-300"}`}
                >
                  <span className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${checked ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"}`}>
                    {OPTION_LABELS[i]}
                  </span>
                  <span className="text-base text-slate-800">
                    <MathText text={option} />
                  </span>
                </button>
              );
            })}
          </div>

          {error && (
            <p role="alert" className="mt-5 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              <Warn className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}

          <div className="mt-auto flex flex-wrap gap-2 border-t border-slate-100 pt-6">
            <button type="button" onClick={() => goTo(index - 1)} disabled={index === 0} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
              Previous
            </button>
            <button type="button" onClick={markAndNext} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700">
              <Flag className="h-4 w-4" aria-hidden="true" /> Mark for Review &amp; Next
            </button>
            <button type="button" onClick={clearResponse} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <Eraser className="h-4 w-4" aria-hidden="true" /> Clear Response
            </button>
            <button type="button" onClick={saveAndNext} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
              Save &amp; Next
            </button>
            <span className="self-center text-xs text-slate-500" aria-live="polite">
              {saveState === "saving" ? "Saving…" : saveState === "saved" ? "All changes saved" : ""}
            </span>
            <button type="button" onClick={() => setConfirming(true)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700">
              <Send className="h-4 w-4" aria-hidden="true" /> Submit Test
            </button>
          </div>
        </section>

        <aside className="flex w-full flex-col rounded-2xl bg-white p-5 shadow-sm lg:w-80 lg:shrink-0 lg:overflow-y-auto">
          <h2 className="text-sm font-bold text-slate-900">Question palette</h2>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600">
            <Legend swatch="bg-emerald-500" label={`Answered (${counts.answered})`} />
            <Legend swatch="bg-rose-500" label={`Not answered (${counts.notAnswered})`} />
            <Legend swatch="bg-violet-600" label={`Marked (${counts.marked})`} />
            <Legend swatch="bg-slate-300" label={`Not visited (${counts.notVisited})`} />
          </dl>
          <div className="mt-5 grid grid-cols-5 gap-2 sm:grid-cols-8 lg:grid-cols-5">
            {questions.map((q, i) => {
              const status = statusOf(answers[q.id]);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => goTo(i)}
                  aria-label={`Question ${i + 1}, ${STATUS_TEXT[status]}`}
                  aria-current={i === index ? "step" : undefined}
                  className={`h-10 rounded-lg text-sm font-bold transition ${PALETTE_CLASS[status]} ${i === index ? "outline outline-2 outline-offset-2 outline-indigo-600" : ""}`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-slate-500">Marked questions stay purple. A green ring on a purple tile means the question is answered and marked.</p>
        </aside>
      </div>

      {confirming && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-labelledby="submit-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="submit-title" className="text-lg font-bold">Submit this test?</h2>
            <p className="mt-2 text-sm text-slate-600">
              You cannot change answers after submitting. Results are scored on the server.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg bg-emerald-50 p-3"><dt className="text-xs text-emerald-700">Answered</dt><dd className="text-lg font-bold">{counts.answered}</dd></div>
              <div className="rounded-lg bg-rose-50 p-3"><dt className="text-xs text-rose-700">Not answered</dt><dd className="text-lg font-bold">{counts.notAnswered}</dd></div>
              <div className="rounded-lg bg-violet-50 p-3"><dt className="text-xs text-violet-700">Marked</dt><dd className="text-lg font-bold">{counts.marked}</dd></div>
              <div className="rounded-lg bg-slate-100 p-3"><dt className="text-xs text-slate-600">Not visited</dt><dd className="text-lg font-bold">{counts.notVisited}</dd></div>
            </dl>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Keep testing
              </button>
              <button
                type="button"
                onClick={() => void submit("manual")}
                disabled={submitting !== null}
                className="rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {submitting === "manual" ? "Submitting…" : "Yes, submit"}
              </button>
            </div>
          </div>
        </div>
      )}

      {submitting === "auto" && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/80 p-4 text-white" role="status">
          <div className="text-center">
            <p className="text-2xl font-bold">Time is up</p>
            <p className="mt-2 text-sm text-slate-300">Submitting your answers and preparing your Report Card…</p>
          </div>
        </div>
      )}
    </div>
  );
}

function markVisited(map: AnswerMap, questionId: string | undefined): AnswerMap {
  if (!questionId || map[questionId]?.visited) return map;
  const current = map[questionId] ?? { selected: null, marked: false, timeSec: 0 };
  return { ...map, [questionId]: { ...current, visited: true } };
}

const STATUS_TEXT: Record<QuestionStatus, string> = {
  not_visited: "not visited",
  not_answered: "not answered",
  answered: "answered",
  marked: "marked for review",
  answered_marked: "answered and marked for review",
};

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-block h-3.5 w-3.5 rounded ${swatch}`} aria-hidden="true" />
      <dd>{label}</dd>
    </div>
  );
}
