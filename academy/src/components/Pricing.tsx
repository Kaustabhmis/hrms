"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, Crown } from "lucide-react";
import { TiltCard } from "@/components/TiltCard";
import { TIER_PRICE_INR, PREMIUM_MOCK_CREDITS, type BillingInterval, type PaidTier } from "@/lib/razorpay";

const SAVING_PCT = (tier: PaidTier) => {
  const monthlyYear = TIER_PRICE_INR[tier].monthly * 12;
  return Math.round((1 - TIER_PRICE_INR[tier].yearly / monthlyYear) * 100);
};

/** Monthly / yearly pricing with a toggle. Yearly shows the per-month equivalent and the saving. */
export function Pricing() {
  const [billing, setBilling] = useState<BillingInterval>("monthly");
  const yearly = billing === "yearly";

  return (
    <section id="pricing" className="scroll-mt-20 bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">Simple, transparent pricing</h2>
          <p className="mt-3 text-slate-600">Start free. Upgrade when you need the full syllabus or mock tests. Cancel any time from your Razorpay mandate.</p>
        </div>

        <div className="mt-8 flex justify-center">
          <div role="radiogroup" aria-label="Billing period" className="inline-flex rounded-full bg-slate-100 p-1 text-sm font-semibold">
            {(["monthly", "yearly"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={billing === option}
                onClick={() => setBilling(option)}
                className={`rounded-full px-5 py-2 transition ${billing === option ? "bg-white text-slate-900 shadow" : "text-slate-600"}`}
              >
                {option === "monthly" ? "Monthly" : "Yearly"}
                {option === "yearly" && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Save ~{SAVING_PCT("premium_300")}%</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          <PriceCard
            name="Free"
            tagline="Try the academy"
            price="₹0"
            period="forever"
            features={["Chapters 1–2 of every subject", "1 global sample timed MCQ test", "Chapter practice quizzes for free chapters"]}
            cta="Start free"
            href="/signup"
          />
          <PriceCard
            name="Study Plan"
            tagline="Full syllabus for every board and exam"
            price={yearly ? `₹${TIER_PRICE_INR.study_100.yearly.toLocaleString("en-IN")}` : `₹${TIER_PRICE_INR.study_100.monthly}`}
            period={yearly ? `per year · ₹${Math.round(TIER_PRICE_INR.study_100.yearly / 12)}/month` : "per month"}
            features={["Unlimited access to all study notes", "Formula sheets and solved examples", "Chapter practice quizzes for every chapter", "No mock tests on this plan"]}
            cta="Start Study Plan"
            href={`/subscribe?plan=study_100&billing=${billing}`}
          />
          <PriceCard
            highlighted
            name="Premium Plan"
            tagline="Everything plus exam-day practice"
            price={yearly ? `₹${TIER_PRICE_INR.premium_300.yearly.toLocaleString("en-IN")}` : `₹${TIER_PRICE_INR.premium_300.monthly}`}
            period={yearly ? `per year · ₹${Math.round(TIER_PRICE_INR.premium_300.yearly / 12)}/month` : "per month"}
            features={[
              "Everything in Study Plan",
              yearly ? `${PREMIUM_MOCK_CREDITS.yearly} timed online mock tests across the year (${PREMIUM_MOCK_CREDITS.monthly} a month)` : `${PREMIUM_MOCK_CREDITS.monthly} full-length timed online mock tests every month`,
              "Instant detailed results and topic-wise analysis",
              "Downloadable, printable Report Cards",
            ]}
            cta="Go Premium"
            href={`/subscribe?plan=premium_300&billing=${billing}`}
          />
        </div>
        <p className="mt-8 text-center text-xs text-slate-500">
          {yearly
            ? "Yearly plans are billed once a year through Razorpay. Mock-test credits refill at each annual renewal and do not roll over."
            : "Monthly plans renew every month through Razorpay. Mock-test credits reset at the start of each paid billing cycle."}
        </p>
      </div>
    </section>
  );
}

function PriceCard(props: {
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: string[];
  cta: string;
  href: string;
  highlighted?: boolean;
}) {
  const { name, price, period, tagline, features, cta, href, highlighted } = props;
  return (
    <TiltCard className="h-full">
    <div className={`relative flex h-full flex-col rounded-2xl p-8 ${highlighted ? "bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white ring-1 ring-amber-300/50 shadow-[0_40px_90px_-30px_rgba(79,70,229,0.7)] lg:-my-4" : "glass-card text-slate-900"}`}>
      {highlighted && (
        <span className="absolute -top-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-amber-400 px-3 py-1 text-xs font-bold text-slate-900">
          <Crown className="h-3.5 w-3.5" aria-hidden="true" /> Most complete
        </span>
      )}
      <h3 className={`text-lg font-bold ${highlighted ? "text-amber-300" : "text-indigo-600"}`}>{name}</h3>
      <p className={`mt-1 text-sm ${highlighted ? "text-slate-300" : "text-slate-500"}`}>{tagline}</p>
      <p className="mt-6 flex flex-wrap items-baseline gap-1">
        <span className="text-5xl font-extrabold tracking-tight">{price}</span>
        <span className={`text-sm ${highlighted ? "text-slate-300" : "text-slate-500"}`}>{period}</span>
      </p>
      <ul className="mt-6 flex-1 space-y-3 text-sm">
        {features.map((f) => (
          <li key={f} className="flex gap-2">
            <Check className={`mt-0.5 h-4 w-4 shrink-0 ${highlighted ? "text-amber-300" : "text-emerald-600"}`} aria-hidden="true" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <Link href={href} className={`mt-8 inline-flex justify-center rounded-lg px-5 py-3 text-sm font-semibold transition ${highlighted ? "bg-amber-400 text-slate-900 hover:bg-amber-300" : "bg-indigo-600 text-white hover:bg-indigo-700"}`}>
        {cta}
      </Link>
    </div>
    </TiltCard>
  );
}
