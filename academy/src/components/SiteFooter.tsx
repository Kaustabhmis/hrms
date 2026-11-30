import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="no-print border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>© {new Date().getFullYear()} BISCS Academy. Prices in Indian Rupees (INR), inclusive of applicable taxes.</p>
        <nav className="flex gap-5" aria-label="Footer">
          <Link href="/mock-tests" className="hover:text-indigo-600">Mock Tests</Link>
          <Link href="/login" className="hover:text-indigo-600">Log in</Link>
          <Link href="/signup" className="hover:text-indigo-600">Sign up</Link>
        </nav>
      </div>
    </footer>
  );
}
