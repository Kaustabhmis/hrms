import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, Lock } from "lucide-react";
import { getCategory, getExam, subjectSlugs } from "@/data/exams";
import { listChapters } from "@/lib/content";
import { getEntitlement, canReadNotes } from "@/lib/access";

export const dynamic = "force-dynamic";

interface Params {
  category: string;
  exam: string;
  subject: string;
}

export async function generateMetadata({ params: paramsP }: { params: Promise<Params> }): Promise<Metadata> {
  const params = await paramsP;
  const exam = getExam(params.category, params.exam);
  const subject = exam ? subjectSlugs(exam).find((s) => s.slug === params.subject) : undefined;
  if (!exam || !subject) return { title: "Subject not found" };
  return { title: `${subject.name} — ${exam.name}` };
}

export default async function SubjectPage({ params: paramsP }: { params: Promise<Params> }) {
  const params = await paramsP;
  const category = getCategory(params.category);
  const exam = getExam(params.category, params.exam);
  const subject = exam ? subjectSlugs(exam).find((s) => s.slug === params.subject) : undefined;
  if (!category || !exam || !subject) notFound();

  const chapters = listChapters(category.slug, exam.slug, subject.slug);
  const ent = await getEntitlement();

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li><Link href={`/exams/${category.slug}/${exam.slug}`} className="hover:text-indigo-600">{exam.name}</Link></li>
          <li aria-hidden="true">/</li>
          <li className="font-medium text-slate-800">{subject.name}</li>
        </ol>
      </nav>

      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">{subject.name}</h1>
      <p className="mt-1 text-slate-600">{exam.name} · {chapters.length} {chapters.length === 1 ? "chapter" : "chapters"}</p>

      {chapters.length === 0 ? (
        <div className="mt-10 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
          <p className="font-semibold text-slate-900">Notes for this subject are being prepared.</p>
          <p className="mt-2 text-sm">Check back soon, or explore the <Link href={`/mock-tests?exam=${exam.slug}`} className="font-medium text-indigo-600 underline">mock tests</Link> for {exam.name}.</p>
        </div>
      ) : (
        <ol className="mt-8 space-y-3">
          {chapters.map((ch) => {
            const unlocked = canReadNotes(ent.tier, ch.access);
            return (
              <li key={ch.chapterSlug}>
                <Link
                  href={`/exams/${category.slug}/${exam.slug}/${subject.slug}/${ch.chapterSlug}`}
                  className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 transition hover:border-indigo-300 hover:shadow-md"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Chapter {ch.chapterNumber}</p>
                    <p className="truncate text-lg font-semibold text-slate-900">{ch.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500">Last updated {ch.lastUpdated}</p>
                  </div>
                  {ch.access === "free" ? (
                    <span className="shrink-0 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Free</span>
                  ) : unlocked ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"><Check className="h-3.5 w-3.5" aria-hidden="true" /> Unlocked</span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> Study Plan</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
