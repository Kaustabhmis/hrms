import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MDXRemote } from "next-mdx-remote/rsc";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getCategory, getExam, subjectSlugs } from "@/data/exams";
import { getChapter, getChapterQuiz, listChapters, previewBody } from "@/lib/content";
import { canReadNotes, getEntitlement } from "@/lib/access";
import { mdxComponents } from "@/components/mdx-components";
import { Paywall } from "@/components/Paywall";
import { PracticeQuiz } from "@/components/PracticeQuiz";

export const dynamic = "force-dynamic";

interface Params {
  category: string;
  exam: string;
  subject: string;
  chapter: string;
}

export async function generateMetadata({ params: paramsP }: { params: Promise<Params> }): Promise<Metadata> {
  const params = await paramsP;
  const found = getChapter(params.category, params.exam, params.subject, params.chapter);
  if (!found) return { title: "Chapter not found" };
  return {
    title: `${found.meta.title} — ${found.meta.exam} ${found.meta.subject}`,
    description: `Revision notes, key formulas and practice questions for ${found.meta.title}.`,
  };
}

export default async function ChapterPage({ params: paramsP }: { params: Promise<Params> }) {
  const params = await paramsP;
  const category = getCategory(params.category);
  const exam = getExam(params.category, params.exam);
  const subject = exam ? subjectSlugs(exam).find((s) => s.slug === params.subject) : undefined;
  const found = getChapter(params.category, params.exam, params.subject, params.chapter);
  if (!category || !exam || !subject || !found) notFound();

  const ent = await getEntitlement();
  const locked = !canReadNotes(ent.tier, found.meta.access);
  const body = locked ? previewBody(found.body, 0.25) : found.body;
  const quiz = locked ? [] : getChapterQuiz(params.category, params.exam, params.subject, params.chapter);

  const chapters = listChapters(params.category, params.exam, params.subject);
  const index = chapters.findIndex((c) => c.chapterSlug === params.chapter);
  const prev = index > 0 ? chapters[index - 1] : null;
  const next = index >= 0 && index < chapters.length - 1 ? chapters[index + 1] : null;
  const base = `/exams/${category.slug}/${exam.slug}/${subject.slug}`;
  const here = `${base}/${params.chapter}`;

  return (
    <article className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-slate-500">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li><Link href={`/exams/${category.slug}/${exam.slug}`} className="hover:text-indigo-600">{exam.name}</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link href={base} className="hover:text-indigo-600">{subject.name}</Link></li>
          <li aria-hidden="true">/</li>
          <li className="font-medium text-slate-800">Chapter {found.meta.chapterNumber}</li>
        </ol>
      </nav>

      <header className="mt-5 border-b border-slate-200 pb-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">
          {found.meta.exam} · {found.meta.subject} · Chapter {found.meta.chapterNumber}
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">{found.meta.title}</h1>
        <p className="mt-2 text-sm text-slate-500">
          Last updated {found.meta.lastUpdated} · {found.meta.access === "free" ? "Free chapter" : "Study Plan chapter"}
        </p>
      </header>

      <div className="mt-6">
        <MDXRemote
          source={body}
          components={mdxComponents}
          options={{ mdxOptions: { remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: [rehypeKatex] } }}
        />
      </div>

      {locked && <Paywall signedIn={ent.userId !== null} nextPath={here} />}

      {!locked && quiz.length > 0 && <PracticeQuiz questions={quiz} />}

      <nav aria-label="Chapter navigation" className="no-print mt-12 grid gap-3 border-t border-slate-200 pt-6 sm:grid-cols-2">
        {prev ? (
          <Link href={`${base}/${prev.chapterSlug}`} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm hover:border-indigo-300">
            <ChevronLeft className="h-4 w-4 text-slate-400" aria-hidden="true" />
            <span><span className="block text-xs text-slate-500">Previous</span><span className="font-semibold text-slate-900">{prev.title}</span></span>
          </Link>
        ) : <span />}
        {next ? (
          <Link href={`${base}/${next.chapterSlug}`} className="flex items-center justify-end gap-2 rounded-xl border border-slate-200 bg-white p-4 text-right text-sm hover:border-indigo-300 sm:col-start-2">
            <span><span className="block text-xs text-slate-500">Next</span><span className="font-semibold text-slate-900">{next.title}</span></span>
            <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </Link>
        ) : null}
      </nav>
    </article>
  );
}
