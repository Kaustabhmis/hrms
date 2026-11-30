"use client";

import { useState } from "react";
import { CircleCheck, CircleX, RotateCcw } from "lucide-react";
import { MathText } from "@/components/MathText";
import type { QuizQuestion } from "@/lib/content";

const LABELS = ["A", "B", "C", "D"];

/** Interactive chapter quiz: answer, see the correct option and explanation straight away, then the score. */
export function PracticeQuiz({ questions }: { questions: QuizQuestion[] }) {
  const [current, setCurrent] = useState(0);
  const [picks, setPicks] = useState<(number | null)[]>(() => questions.map(() => null));
  const [finished, setFinished] = useState(false);

  const q = questions[current];
  const picked = picks[current];
  const answered = picked !== null;
  const score = picks.reduce<number>((sum, pick, i) => sum + (pick !== null && pick === questions[i].correctIndex ? 1 : 0), 0);

  function choose(optionIndex: number) {
    if (answered) return;
    setPicks((prev) => prev.map((p, i) => (i === current ? optionIndex : p)));
  }

  function restart() {
    setPicks(questions.map(() => null));
    setCurrent(0);
    setFinished(false);
  }

  return (
    <section id="practice-quiz" aria-labelledby="quiz-title" className="print-break-avoid mt-12 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8 no-print">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="quiz-title" className="text-xl font-bold text-slate-900">Practice quiz · {questions.length} questions</h2>
        {!finished && (
          <p className="text-sm font-semibold text-slate-500">
            Question {current + 1} of {questions.length}
          </p>
        )}
      </div>

      {finished ? (
        <div className="mt-6 text-center">
          <p className="text-5xl font-extrabold text-indigo-600">
            {score}
            <span className="text-2xl text-slate-400"> / {questions.length}</span>
          </p>
          <p className="mt-2 text-slate-600">
            {score === questions.length ? "Perfect score. Try the mock tests to test yourself under exam conditions." : score >= questions.length * 0.7 ? "Strong work. Review the explanations for the ones you missed." : "Revise the chapter notes and try again."}
          </p>
          <button type="button" onClick={restart} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restart quiz
          </button>
        </div>
      ) : (
        <>
          <div className="mt-5 h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${((current + (answered ? 1 : 0)) / questions.length) * 100}%` }} />
          </div>

          <p className="mt-6 text-xs font-semibold uppercase tracking-wide text-indigo-600">{q.topic}</p>
          <div className="mt-2 text-lg font-medium leading-relaxed text-slate-900">
            <MathText text={q.question} />
          </div>

          <div role="radiogroup" aria-label={`Options for question ${current + 1}`} className="mt-5 space-y-3">
            {q.options.map((option, i) => {
              const isCorrect = i === q.correctIndex;
              const isPicked = picked === i;
              let style = "border-slate-200 bg-white hover:border-indigo-300";
              if (answered && isCorrect) style = "border-emerald-500 bg-emerald-50";
              else if (answered && isPicked) style = "border-rose-500 bg-rose-50";
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={isPicked}
                  disabled={answered}
                  onClick={() => choose(i)}
                  className={`flex w-full items-start gap-3 rounded-xl border-2 px-4 py-3 text-left transition disabled:cursor-default ${style}`}
                >
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-700">{LABELS[i]}</span>
                  <span className="flex-1 text-slate-800">
                    <MathText text={option} />
                  </span>
                  {answered && isCorrect && <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-label="Correct answer" />}
                  {answered && isPicked && !isCorrect && <CircleX className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-label="Your answer, incorrect" />}
                </button>
              );
            })}
          </div>

          {answered && (
            <div className={`mt-5 rounded-xl p-4 text-sm ${picked === q.correctIndex ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>
              <p className="font-semibold">{picked === q.correctIndex ? "Correct" : "Not quite"}</p>
              <div className="mt-1 leading-relaxed text-slate-800">
                <MathText text={q.explanation} />
              </div>
            </div>
          )}

          <div className="mt-6 flex justify-between gap-3">
            <button
              type="button"
              onClick={() => setCurrent((c) => Math.max(0, c - 1))}
              disabled={current === 0}
              className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            {current < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrent((c) => c + 1)}
                disabled={!answered}
                className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                Next question
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setFinished(true)}
                disabled={!answered}
                className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                See my score
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
