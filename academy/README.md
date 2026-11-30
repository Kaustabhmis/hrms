# BISCS Academy

EdTech web app for 80+ school boards and competitive exams. Next.js 14 (App Router), TypeScript, Tailwind CSS, MDX with KaTeX, Supabase (auth, Postgres, RLS) and Razorpay subscriptions.

The rules for content, tiers and marking are in `/CLAUDE.md` at the repository root.

## Quick start

```bash
cd academy
npm install
cp .env.example .env.local      # then fill in the values
npm run dev                     # http://localhost:3000
```

`npm run build` runs the content validator first (`scripts/validate-content.mjs`). The build fails on any content that breaks CLAUDE.md §3.

## 1. Database (Supabase)

1. Create a Supabase project.
2. Open **SQL Editor**, paste `supabase/schema.sql` and run it. It creates `profiles`, `subscriptions` and `test_attempts`, the RLS policies, the signup trigger and the `start_mock_test()` function.
3. Copy the project URL, anon key and service-role key into `.env.local`.

The service-role key bypasses RLS. Use it only on the server (webhook and attempt finalisation). It must never be prefixed with `NEXT_PUBLIC_`.

## 2. Payments (Razorpay)

1. Create four plans under Subscriptions → Plans:
   - Monthly: ₹100 (Study Plan) and ₹300 (Premium Plan). Put their IDs in `RAZORPAY_PLAN_STUDY_100` and `RAZORPAY_PLAN_PREMIUM_300`.
   - Yearly (period `yearly`, interval 1): ₹999 (Study Plan) and ₹2,999 (Premium Plan). Put their IDs in `RAZORPAY_PLAN_STUDY_100_YEARLY` and `RAZORPAY_PLAN_PREMIUM_300_YEARLY`.
   Yearly Premium grants 60 mock-test credits per annual cycle, and monthly Premium grants 5.
2. Add a webhook under Account & Settings → Webhooks:
   - URL: `{NEXT_PUBLIC_SITE_URL}/api/webhooks/razorpay`
   - Events: `subscription.charged`, `subscription.activated`, `subscription.halted`, `subscription.cancelled`
   - Secret: copy into `RAZORPAY_WEBHOOK_SECRET`.

Access is granted only from webhook events. The checkout result page does not grant anything. On `subscription.charged`, the mock-test quota resets: 5 for monthly Premium, 60 for yearly Premium, and 0 for Study Plan. Only one paid plan can be active at a time; switching requires cancelling the current one first.

## 3. Content

| Type | Path | Notes |
|---|---|---|
| Study notes | `content/notes/[category]/[exam]/[subject]/[chapter].mdx` | Frontmatter: `title`, `exam`, `subject`, `chapterNumber`, `access`, `lastUpdated`. Chapters 1–2 are `free`; later chapters are `study_100`. |
| Chapter quiz | `…/[chapter].quiz.json` | Exactly 10 questions, shown as an interactive quiz after the notes. |
| Mock test | `content/mock-tests/[exam]/[test-slug].json` | `durationMinutes`, `marksPerQuestion`, `negativeMarks` (0, 0.25, 0.33 or 1), `isSample`, `topicLinks`, and the questions. |

The exam registry is in `src/data/exams.ts`.

## 4. Auto-publisher

`.github/workflows/auto-publish.yml` (at the repository root) runs every 6 hours. It takes the next three pending items from `scripts/curriculum-queue.json`, generates content, runs the build and pushes to `main`.

Add the repository secret `ANTHROPIC_API_KEY` before enabling it.

## Deploy to Netlify

1. In Netlify, **Add new site → Import an existing project**, and select this repository.
2. Set **Base directory** to `academy`. Build command and Node version come from `netlify.toml`.
3. Under **Site configuration → Environment variables**, add every variable from `.env.example`. Use the live Razorpay keys and plan IDs for production.
4. Set `NEXT_PUBLIC_SITE_URL` to the Netlify URL (for example `https://your-site.netlify.app`), then redeploy.
5. In **Supabase → Authentication → URL Configuration**, set the Site URL to the Netlify URL, and add `https://your-site.netlify.app/auth/callback` to the redirect URLs. Without this, magic links and email confirmations fail.
6. In Razorpay, point the webhook at `https://your-site.netlify.app/api/webhooks/razorpay`.

The auto-publisher pushes to `main`, so each run triggers a Netlify deploy. A failed build leaves the previous deploy live.

## Structure

```
src/app/                    routes (landing, exams, mock tests, dashboard, report card, auth, API)
src/components/             UI: CBT runner, practice quiz, paywall, auth forms, header
src/lib/supabase/           browser, server (RLS), and admin (service role) clients
src/lib/exam-engine.ts      grading, answer sanitising and timer formatting (client-safe)
src/lib/attempts.ts         server-side attempt finalisation
src/lib/razorpay.ts         plan mapping, subscription API, webhook signature check
supabase/schema.sql         tables, RLS, triggers and start_mock_test()
```

## Security notes

- Mock-test answers and explanations are never sent to the browser before submission. Scoring runs on the server.
- The timer is server-anchored (`expires_at`). An attempt that has run out is scored from its last saved answers, even if the page is refreshed or closed.
- Saves are accepted only while the attempt is open and within a 60-second grace window, enforced both in the API and in the RLS policy.
- The webhook rejects requests whose `X-Razorpay-Signature` does not match the raw body (constant-time comparison).
