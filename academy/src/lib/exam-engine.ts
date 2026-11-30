// Pure, client-safe exam logic: types, answer state, grading and timer formatting.
// No Node built-ins here, so the CBT runner (a Client Component) can import it.

export interface MockQuestion {
  id: string;
  topic: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
}

export interface MockTest {
  slug: string;
  exam: string;
  examName: string;
  title: string;
  description: string;
  durationMinutes: number;
  marksPerQuestion: number;
  negativeMarks: number;
  isSample: boolean;
  /** Topic name -> study chapter path (e.g. /exams/school-boards/cbse/physics/...). */
  topicLinks: Record<string, string>;
  questions: MockQuestion[];
}

/** A question as the candidate sees it. The answer key and explanation are never sent to the browser. */
export interface PublicQuestion {
  id: string;
  topic: string;
  question: string;
  options: [string, string, string, string];
}

export type QuestionStatus = "not_visited" | "not_answered" | "answered" | "marked" | "answered_marked";

export interface AnswerState {
  selected: number | null;
  marked: boolean;
  visited: boolean;
  timeSec: number;
}

export type AnswerMap = Record<string, AnswerState>;

export interface TopicBreakdown {
  topic: string;
  total: number;
  attempted: number;
  correct: number;
  wrong: number;
  skipped: number;
  /** Correct answers as a share of all questions on this topic (unanswered counts as not correct). */
  scorePct: number;
  band: "strong" | "moderate" | "weak";
}

export interface QuestionResult {
  id: string;
  topic: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: number;
  selected: number | null;
  explanation: string;
  timeSec: number;
  outcome: "correct" | "wrong" | "skipped";
}

export interface ScoreSummary {
  score: number;
  maxScore: number;
  correct: number;
  wrong: number;
  skipped: number;
  attempted: number;
  /** Correct as a share of attempted questions. */
  accuracyPct: number;
  /** Score as a share of the maximum (never below 0). */
  percentagePct: number;
  topicBreakdown: TopicBreakdown[];
  questionResults: QuestionResult[];
}

export function toPublicQuestions(test: MockTest): PublicQuestion[] {
  return test.questions.map(({ id, topic, question, options }) => ({ id, topic, question, options }));
}

export function emptyAnswers(test: MockTest): AnswerMap {
  const map: AnswerMap = {};
  for (const q of test.questions) {
    map[q.id] = { selected: null, marked: false, visited: false, timeSec: 0 };
  }
  return map;
}

/**
 * Validates an answer payload from the browser. Unknown keys and out-of-range values are dropped,
 * so a client cannot store anything except a choice index 0–3 and a time in seconds.
 */
export function sanitizeAnswers(test: MockTest, input: unknown, previous: AnswerMap = {}): AnswerMap {
  const result = emptyAnswers(test);
  for (const q of test.questions) {
    const prior = previous[q.id];
    if (prior) result[q.id] = { ...prior };
  }
  if (!input || typeof input !== "object") return result;

  const source = input as Record<string, Partial<AnswerState>>;
  for (const q of test.questions) {
    const incoming = source[q.id];
    if (!incoming || typeof incoming !== "object") continue;

    const selected =
      typeof incoming.selected === "number" && Number.isInteger(incoming.selected) && incoming.selected >= 0 && incoming.selected <= 3
        ? incoming.selected
        : null;
    const timeSec =
      typeof incoming.timeSec === "number" && Number.isFinite(incoming.timeSec) && incoming.timeSec >= 0
        ? Math.min(Math.floor(incoming.timeSec), 24 * 60 * 60)
        : 0;

    result[q.id] = {
      selected,
      marked: incoming.marked === true,
      visited: incoming.visited === true || selected !== null || incoming.marked === true,
      timeSec,
    };
  }
  return result;
}

export function statusOf(state: AnswerState | undefined): QuestionStatus {
  if (!state || !state.visited) return "not_visited";
  if (state.marked) return state.selected !== null ? "answered_marked" : "marked";
  return state.selected !== null ? "answered" : "not_answered";
}

/** Grades an attempt. Each correct answer adds marksPerQuestion; each wrong answer deducts negativeMarks; skipped questions score 0. */
export function scoreAttempt(test: MockTest, answers: AnswerMap): ScoreSummary {
  let correct = 0;
  let wrong = 0;
  let skipped = 0;
  const topicMap = new Map<string, Omit<TopicBreakdown, "scorePct" | "band">>();
  const questionResults: QuestionResult[] = [];

  for (const q of test.questions) {
    const state = answers[q.id];
    const selected = state?.selected ?? null;
    let outcome: QuestionResult["outcome"];
    if (selected === null) {
      skipped++;
      outcome = "skipped";
    } else if (selected === q.correctIndex) {
      correct++;
      outcome = "correct";
    } else {
      wrong++;
      outcome = "wrong";
    }

    const t = topicMap.get(q.topic) ?? { topic: q.topic, total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0 };
    t.total++;
    if (outcome === "skipped") {
      t.skipped++;
    } else {
      t.attempted++;
      if (outcome === "correct") t.correct++;
      else t.wrong++;
    }
    topicMap.set(q.topic, t);

    questionResults.push({
      id: q.id,
      topic: q.topic,
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      selected,
      explanation: q.explanation,
      timeSec: state?.timeSec ?? 0,
      outcome,
    });
  }

  const attempted = correct + wrong;
  const score = Math.round((correct * test.marksPerQuestion - wrong * test.negativeMarks) * 100) / 100;
  const maxScore = test.questions.length * test.marksPerQuestion;

  const topicBreakdown: TopicBreakdown[] = [...topicMap.values()].map((t) => {
    const scorePct = t.total > 0 ? Math.round((t.correct / t.total) * 1000) / 10 : 0;
    const band: TopicBreakdown["band"] = scorePct >= 70 ? "strong" : scorePct >= 50 ? "moderate" : "weak";
    return { ...t, scorePct, band };
  });

  return {
    score,
    maxScore,
    correct,
    wrong,
    skipped,
    attempted,
    accuracyPct: attempted > 0 ? Math.round((correct / attempted) * 10000) / 100 : 0,
    percentagePct: maxScore > 0 ? Math.round((Math.max(score, 0) / maxScore) * 10000) / 100 : 0,
    topicBreakdown,
    questionResults,
  };
}

/** "MM:SS", or "H:MM:SS" for an hour or more. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
