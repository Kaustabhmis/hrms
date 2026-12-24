# Launch BISCS Academy with Google Apps Script

| File | What it is |
|---|---|
| `index.html` | The whole website: HTML, CSS and JavaScript |
| `Code.gs` | The server: sign-in, plans, timed tests, scoring |
| `Content.gs` | Paid chapters and answer keys. Never put this on a public host. |
| `appsscript.json` | Optional project settings |

## 1. Create the project (10 minutes)

1. Open https://script.google.com and choose **New project**. Name it `BISCS Academy`.
2. Replace everything in `Code.gs` with this folder's `Code.gs`.
3. Click **+ > Script**, name it `Content`, and paste `Content.gs`.
4. Click **+ > HTML**, name it `index` (lower case, no `.html`), and paste `index.html`.
5. Save. Choose `setup` in the toolbar, click **Run**, and allow the permissions. This creates a Sheet called **BISCS Academy Database** in your Drive.

Google may warn that the app is unverified, because it is your own script. Choose **Advanced > Go to BISCS Academy**.

## 2. Put it online

1. Click **Deploy > New deployment**, then the gear, then **Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
3. Copy the web app URL ending in `/exec`. The site is live there.

### Optional: your own address on Netlify

The Google address is long and shows a Google notice at the top. For a clean address:

1. In a copy of `index.html`, paste your `/exec` URL into `window.BISCS_API_URL = '';` near the top.
2. Put that one file in an empty folder and drag the folder to https://app.netlify.com/drop.

Upload only `index.html`. `Content.gs` and `Code.gs` must stay in Apps Script.

## 3. Turn on payments

1. In Razorpay, create four plans under **Subscriptions > Plans**: ₹100 and ₹300 monthly, ₹799 and ₹2,499 yearly.
2. In Apps Script open **Project Settings > Script Properties** and add:

| Property | Value |
|---|---|
| `RAZORPAY_KEY_ID` | Razorpay key id |
| `RAZORPAY_KEY_SECRET` | Razorpay key secret |
| `RAZORPAY_PLAN_STUDY_100` | plan id of ₹100 a month |
| `RAZORPAY_PLAN_STUDY_100_YEARLY` | plan id of ₹799 a year |
| `RAZORPAY_PLAN_PREMIUM_300` | plan id of ₹300 a month |
| `RAZORPAY_PLAN_PREMIUM_300_YEARLY` | plan id of ₹2,499 a year |

Start with Razorpay **test** keys, buy each plan once, then switch to live keys and live plan ids. No webhook is needed: the server asks Razorpay for the true status when a student returns from paying, when a paid period ends, and once a day.

If a price changes, change it in Razorpay **and** in `PRICES_` in `Code.gs`, then rebuild. The site only displays prices; Razorpay decides what is charged.

## Changing things later

- After editing files in Apps Script, use **Deploy > Manage deployments > Edit > New version**. Saving alone does not update the live site.
- To add chapters or tests, edit `academy/content/`, then run `npm run build:appsscript` in `academy/`. Paste the new `Content.gs` and `index.html`.
- `npm run test:appsscript` checks the server against simulated Google and Razorpay services.

## Limits to know about

- Sign-in codes are sent from your Google account, which has a daily email limit (lower on free Gmail than on Google Workspace).
- Google limits how many requests one script handles at once. This suits a launch and small batches. For hundreds of students testing together, use the Next.js app in `academy/`.
