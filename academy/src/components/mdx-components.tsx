type MDXComponents = Record<string, (props: Record<string, unknown>) => React.ReactNode>;

/** Styles for elements inside study notes. Kept in code so notes need no extra CSS. */
export const mdxComponents: MDXComponents = {
  h1: (props) => <h1 className="mt-10 scroll-mt-24 text-3xl font-extrabold tracking-tight text-slate-900 first:mt-0" {...props} />,
  h2: (props) => <h2 className="mt-10 scroll-mt-24 border-b border-slate-200 pb-2 text-2xl font-bold tracking-tight text-slate-900 first:mt-0" {...props} />,
  h3: (props) => <h3 className="mt-8 scroll-mt-24 text-xl font-semibold text-slate-900" {...props} />,
  h4: (props) => <h4 className="mt-6 text-lg font-semibold text-slate-800" {...props} />,
  p: (props) => <p className="my-4 leading-relaxed text-slate-700" {...props} />,
  ul: (props) => <ul className="my-4 list-disc space-y-2 pl-6 text-slate-700 marker:text-indigo-500" {...props} />,
  ol: (props) => <ol className="my-4 list-decimal space-y-2 pl-6 text-slate-700 marker:font-semibold marker:text-indigo-600" {...props} />,
  li: (props) => <li className="leading-relaxed" {...props} />,
  a: (props) => <a className="font-medium text-indigo-600 underline underline-offset-2 hover:text-indigo-800" {...props} />,
  strong: (props) => <strong className="font-semibold text-slate-900" {...props} />,
  blockquote: (props) => (
    <blockquote className="my-6 rounded-r-lg border-l-4 border-amber-400 bg-amber-50 px-5 py-3 text-slate-800" {...props} />
  ),
  hr: () => <hr className="my-10 border-slate-200" />,
  table: (props) => (
    <div className="my-6 overflow-x-auto rounded-lg border border-slate-200">
      <table className="min-w-full divide-y divide-slate-200 text-sm" {...props} />
    </div>
  ),
  thead: (props) => <thead className="bg-slate-50" {...props} />,
  th: (props) => <th className="px-4 py-2.5 text-left font-semibold text-slate-900" {...props} />,
  td: (props) => <td className="border-t border-slate-100 px-4 py-2.5 text-slate-700" {...props} />,
  code: (props) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.9em] text-rose-700" {...props} />,
  pre: (props) => <pre className="my-5 overflow-x-auto rounded-lg bg-slate-900 p-4 text-sm text-slate-100" {...props} />,
};
