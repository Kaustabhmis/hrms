"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { CATEGORIES, EXAMS, markingLabel, slugify, type Exam } from "@/data/exams";

type TabValue = "all" | (typeof CATEGORIES)[number]["slug"];

interface SearchHit {
  key: string;
  href: string;
  label: string;
  context: string;
}

function buildHits(query: string): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SearchHit[] = [];
  for (const exam of EXAMS) {
    const category = CATEGORIES.find((c) => c.slug === exam.category);
    const examMatch =
      exam.name.toLowerCase().includes(q) ||
      exam.fullName.toLowerCase().includes(q) ||
      exam.slug.includes(slugify(q)) ||
      (category?.name.toLowerCase().includes(q) ?? false);
    if (examMatch) {
      hits.push({
        key: `exam-${exam.slug}`,
        href: `/exams/${exam.category}/${exam.slug}`,
        label: exam.name,
        context: `${exam.fullName} · ${category?.name ?? ""}`,
      });
    }
    for (const subject of exam.subjects) {
      if (subject.toLowerCase().includes(q)) {
        hits.push({
          key: `subject-${exam.slug}-${slugify(subject)}`,
          href: `/exams/${exam.category}/${exam.slug}/${slugify(subject)}`,
          label: subject,
          context: `${exam.name} · subject`,
        });
      }
    }
  }
  return hits.slice(0, 12);
}

function ExamCard({ exam }: { exam: Exam }) {
  const category = CATEGORIES.find((c) => c.slug === exam.category);
  return (
    <Link
      href={`/exams/${exam.category}/${exam.slug}`}
      className="group flex h-full flex-col rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-bold text-slate-900 group-hover:text-indigo-700">{exam.name}</h3>
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-indigo-600" aria-hidden="true" />
      </div>
      <p className="mt-1 line-clamp-2 text-sm text-slate-500">{exam.fullName}</p>
      <p className="mt-3 flex-1 text-sm text-slate-600">{exam.description}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700">{exam.subjects.length} subjects</span>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">{markingLabel(exam.negativeMarks)}</span>
        {category && <span className="hidden rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700 sm:inline">{category.name}</span>}
      </div>
    </Link>
  );
}

export function ExamExplorer() {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<TabValue>("all");
  const hits = useMemo(() => buildHits(query), [query]);
  const visible = useMemo(() => EXAMS.filter((e) => tab === "all" || e.category === tab), [tab]);
  const activeCategory = CATEGORIES.find((c) => c.slug === tab);

  return (
    <div>
      <div className="relative mx-auto max-w-2xl text-left">
        <label htmlFor="exam-search" className="sr-only">
          Search boards, exams and subjects
        </label>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          id="exam-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search 80+ boards & exams, or a subject like Physics or Quant…"
          className="w-full rounded-2xl border border-slate-300 bg-white py-4 pl-12 pr-4 text-base shadow-sm outline-none ring-indigo-500 transition focus:border-indigo-500 focus:ring-2"
          autoComplete="off"
        />
        {query.trim() && (
          <div className="absolute left-0 right-0 top-full z-30 mt-2 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
            {hits.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-500">No boards, exams or subjects match &ldquo;{query}&rdquo;.</p>
            ) : (
              <ul aria-label="Search results">
                {hits.map((hit) => (
                  <li key={hit.key}>
                    <Link href={hit.href} className="flex flex-col rounded-lg px-3 py-2.5 hover:bg-indigo-50" onClick={() => setQuery("")}>
                      <span className="font-semibold text-slate-900">{hit.label}</span>
                      <span className="text-xs text-slate-500">{hit.context}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="mt-10 flex gap-2 overflow-x-auto pb-2" role="tablist" aria-label="Filter by category">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "all"}
          onClick={() => setTab("all")}
          className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${tab === "all" ? "bg-indigo-600 text-white shadow" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300"}`}
        >
          All ({EXAMS.length})
        </button>
        {CATEGORIES.map((c) => {
          const count = EXAMS.filter((e) => e.category === c.slug).length;
          return (
            <button
              key={c.slug}
              type="button"
              role="tab"
              aria-selected={tab === c.slug}
              onClick={() => setTab(c.slug)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${tab === c.slug ? "bg-indigo-600 text-white shadow" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300"}`}
            >
              {c.name} ({count})
            </button>
          );
        })}
      </div>

      <p className="mt-6 text-left text-sm text-slate-500">
        Showing {visible.length} {visible.length === 1 ? "exam" : "exams"}
        {activeCategory ? ` in ${activeCategory.name}` : ""}
      </p>
      <div className="mt-4 grid gap-4 text-left sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((exam) => (
          <ExamCard key={exam.slug} exam={exam} />
        ))}
      </div>
    </div>
  );
}
