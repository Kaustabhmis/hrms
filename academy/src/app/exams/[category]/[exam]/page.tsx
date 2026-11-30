import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, ChevronRight } from "lucide-react";
import { getCategory, getExam, markingLabel, subjectSlugs } from "@/data/exams";
import { countChaptersBySubject } from "@/lib/content";

interface Params {
  category: string;
  exam: string;
}

export async function generateMetadata({ params: paramsP }: { params: Promise<Params> }): Promise<Metadata> {
  const params = await paramsP;
  const exam = getExam(params.category, params.exam);
  if (!exam) return { title: "Exam not found" };
  return {
    title: `${exam.name} — Study Notes & Mock Tests`,
    description: exam.description,
  };
}

export default async function ExamPage({ params: paramsP }: { params: Promise<Params> }) {
  const params = await paramsP;
  const category = getCategory(params.category);
  const exam = getExam(params.category, params.exam);
  if (!category || !exam) notFound();

  const subjects = subjectSlugs(exam);
  const counts = countChaptersBySubject(category.slug, exam.slug, subjects);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li><Link href="/#explore" className="hover:text-indigo-600">Exams</Link></li>
          <li aria-hidden="true">/</li>
          <li>{category.name}</li>
          <li aria-hidden="true">/</li>
          <li className="font-medium text-slate-800">{exam.name}</li>
        </ol>
      </nav>

      <header className="mt-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">{category.name}</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">{exam.name}</h1>
        <p className="mt-1 text-slate-500">{exam.fullName}</p>
        <p className="mt-4 max-w-3xl text-slate-700">{exam.description}</p>
        <div className="mt-5 flex flex-wrap gap-2 text-sm">
          <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700">{markingLabel(exam.negativeMarks)}</span>
          <span className="rounded-full bg-indigo-50 px-3 py-1 font-medium text-indigo-700">{exam.subjects.length} subjects</span>
          <Link href={`/mock-tests?exam=${exam.slug}`} className="rounded-full bg-amber-50 px-3 py-1 font-medium text-amber-800 hover:bg-amber-100">
            View mock tests →
          </Link>
        </div>
      </header>

      <h2 className="mt-12 text-xl font-bold text-slate-900">Subjects</h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {subjects.map((s) => {
          const count = counts[s.slug] ?? 0;
          return (
            <Link
              key={s.slug}
              href={`/exams/${category.slug}/${exam.slug}/${s.slug}`}
              className="group flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 transition hover:border-indigo-300 hover:shadow-md"
            >
              <span className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <BookOpen className="h-5 w-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold text-slate-900 group-hover:text-indigo-700">{s.name}</span>
                  <span className="block text-xs text-slate-500">
                    {count > 0 ? `${count} ${count === 1 ? "chapter" : "chapters"}` : "Notes being published"}
                  </span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-600" aria-hidden="true" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
