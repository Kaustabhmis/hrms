/**
 * Decorative 3D product scene, built from CSS 3D transforms (no WebGL, no client JavaScript).
 * Three layered panels float above a glowing orbit ring, with depth from translateZ.
 */
export function Hero3D() {
  return (
    <div className="scene relative mx-auto h-[380px] w-full max-w-[460px] sm:h-[460px]" aria-hidden="true">
      <div className="pulse-glow absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-indigo-500/50 via-violet-500/30 to-amber-300/40 blur-3xl" />

      <div className="spin-ring absolute left-1/2 top-1/2 h-[340px] w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-indigo-400/40 shadow-[0_0_40px_rgba(99,102,241,0.25)]" />
      <div className="spin-ring absolute left-1/2 top-1/2 h-[260px] w-[260px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-300/50" style={{ animationDirection: "reverse", animationDuration: "26s" }} />

      <div className="float-slow absolute inset-0 preserve-3d">
        {/* Back panel: mock test progress */}
        <div
          className="glass absolute left-[6%] top-[14%] w-[62%] rounded-2xl p-5"
          style={{ transform: "translateZ(-70px) rotateY(14deg) rotateX(6deg)" }}
        >
          <p className="text-[11px] font-semibold uppercase tracking-widest text-indigo-600">Mock test · NEET UG</p>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">Question 12 / 15</p>
          <div className="mt-4 space-y-2">
            <div className="h-2 w-full rounded-full bg-slate-200/80">
              <div className="h-2 w-[78%] rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" />
            </div>
            <div className="flex gap-1.5">
              {Array.from({ length: 15 }).map((_, i) => (
                <span
                  key={i}
                  className={`h-2 flex-1 rounded-full ${i < 11 ? "bg-emerald-500" : i === 11 ? "bg-violet-600" : "bg-slate-300"}`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Middle panel: report card gauge */}
        <div
          className="glass absolute right-[2%] top-[38%] flex w-[52%] items-center gap-4 rounded-2xl p-5"
          style={{ transform: "translateZ(30px) rotateY(-16deg) rotateX(4deg)" }}
        >
          <div
            className="relative h-20 w-20 shrink-0 rounded-full"
            style={{ background: "conic-gradient(#10b981 0 87%, #e2e8f0 87% 100%)" }}
          >
            <div className="absolute inset-2 flex items-center justify-center rounded-full bg-white text-lg font-extrabold text-slate-900">
              87%
            </div>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">Report card</p>
            <p className="text-sm font-bold text-slate-900">Strong in Electrostatics</p>
            <p className="text-xs text-rose-600">Revise: Current Electricity</p>
          </div>
        </div>

        {/* Front panel: chapter and quiz */}
        <div
          className="absolute bottom-[8%] left-[18%] w-[66%] rounded-2xl border border-white/80 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-5 text-white shadow-[0_40px_80px_-30px_rgba(49,46,129,0.8)]"
          style={{ transform: "translateZ(110px) rotateX(-4deg) rotateY(-4deg)" }}
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-amber-300">CBSE Physics · Chapter 1</p>
            <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">Quiz 9/10</span>
          </div>
          <p className="mt-2 text-base font-semibold leading-snug">Electric Charges and Fields</p>
          <p className="mt-1 text-xs text-slate-300">Coulomb&apos;s law · Gauss&apos;s law · Dipoles</p>
        </div>
      </div>
    </div>
  );
}
