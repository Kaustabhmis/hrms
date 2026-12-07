# Spare Management System — backend and launch guide

The spare-indent register (indent → approval/release → assembly / store →
packing → pre-dispatch inspection → dispatch clearance), running on its own
with a **Google Apps Script** backend: data in a Google Sheet, photos in Google
Drive, mail through Gmail, sign-in and every role rule checked on the server.

```
modules/spares/index.html        the register (the original page, three small edits)
modules/spares/config.js         the one setting you fill in: the web app URL
modules/spares/lib/spm-backend.js  connects the page to the backend
apps-script/spares/*.gs          the backend — paste into an Apps Script project
apps-script/spares/appsscript.json  its manifest (permissions, web app settings)
apps-script/spares/dev/          emulator and tests (Node), for trying it locally
```

## How it fits together

The register was built as a Claude artifact. Everything it stored, read and
sent went through one call, `window.claude.use(...)`: a small document store,
Claude for reading requirement lists, the Gmail and Drive connectors, and file
downloads. Opened anywhere else, none of those existed, so nothing was saved.

`lib/spm-backend.js` provides that same call, backed by the Apps Script web
app, so the register itself is almost untouched. The edits to `index.html`:
it loads `config.js` and the connector, and the *Acting as* picker follows the
signed-in person's seat.

| What the page uses | Now provided by |
|---|---|
| Document store: indents, release, progress, team list | Google Sheet tabs, one row per document |
| Photos and drawings | One JSON file per photo in a Drive folder |
| Live updates | Each open page checks for changes every 20 s (hidden tabs don't check) |
| Owner / can edit / read only | Accounts in the `members` tab, each with a seat and an access level |
| Gmail draft / send of hand-off notes | `GmailApp` / `MailApp`, sent from the account that deployed the script |
| "Sync to Sheet" | A Google Sheet of a fixed name, rewritten in place |
| Reading a screenshot or PDF with Claude | Claude API call from the script (optional; needs an API key) |
| Excel / CSV / print downloads | Ordinary browser downloads |

### Who may do what — decided by the server

Each person signs in with their own email and password. The page cannot grant
itself anything: every write goes to the script, which checks it.

| | Owner | Can edit | Read only |
|---|---|---|---|
| See the register | ✓ | ✓ | ✓ |
| Raise indents, issue, build, inspect, pack, clear | ✓ | ✓ | |
| **Release material** | approver seat only | | |
| **Delete an indent for good** | approver seat only | | |
| Change the team list (names, mail addresses) | ✓ | | |
| Add people, change seats, issue new passwords | ✓ | | |
| Sync to Sheet | approver seat only | | |

- The **approver seat** (`amitabha`) is always an owner. A **viewer** is always
  read only.
- Someone who isn't the approver can still create an indent and re-save it.
  The server only accepts it if every released quantity is unchanged, so
  nothing gets released by the back door. The test suite checks this. It also
  checks that a release typed into the browser's developer console by another
  seat is refused.
- Everyone except an owner is pinned to their own seat in *Acting as*. An owner
  can still stand in for another seat, as the owning device could in the
  artifact. Standing in doesn't give them the approver's server-side powers,
  though.
- Every login, release, deletion, mail and access change is written to the
  `audit` tab.

Passwords are never stored: each account keeps a random salt and an iterated
HMAC-SHA256 hash. Repeated wrong passwords lock that address for 15 minutes. A
wrong password and an unknown address give the same message. Changing a
password, disabling an account or issuing a new one-time password signs that
person out on every device.

---

## The ready-made way (recommended)

`readymade/spare-management.zip` (also unpacked in `readymade/spare-management/`)
is the whole system as **two files to paste into one Apps Script project**:
`Code.gs` (the backend) and `Index.html` (the register). The web app's own
address opens the register, so there's nothing to host and no URL to configure.
The Google account that runs `setup()` becomes the owner. Follow `SETUP.txt`
inside: create project → paste two files → run `setup` → deploy → open the link.

Those files are generated: after changing anything here, run
`node apps-script/spares/build-readymade.js` to rebuild them. The sections below
are the longer route, with the register hosted separately. That suits a company
web server, or when you want the register at your own address.

## On Netlify

`readymade/spare-management-netlify.zip` contains:

- `1-apps-script/Code.gs` — the backend, pasted into Apps Script
- `2-netlify-site/` — the register, dragged onto Netlify (*Add new site → Deploy manually*)
- `SETUP-NETLIFY.txt` — the steps

The one edit is pasting the Apps Script `/exec` URL into `2-netlify-site/config.js`
before the upload. `_headers` stops the page being framed by other sites and
makes browsers pick up a redeploy at once.

To connect this repository to Netlify instead of uploading by hand, the
`netlify.toml` at the root publishes **only** `modules/spares`. Fill in
`modules/spares/config.js` first. Never publish the repository root: it holds
the Android signing keystore.

## Launching it (hosted separately)

About 20 minutes, once. Use the Google account that should **own the data and
send the mail**, for example the production@ mailbox. Mail goes out from this
account, and the Sheet and the photos live in its Drive.

### 1. Create the Apps Script project

1. Go to <https://script.google.com> → **New project**. Name it
   *Spare Management backend*.
2. **Project Settings** (gear icon) → tick **Show "appsscript.json" manifest
   file in editor**.
3. In the editor, create one script file per file in `apps-script/spares/`
   with the same names: `Config`, `Auth`, `Store`, `Services`, `Code` (the
   editor adds `.gs`). Paste each file's contents into its file, and replace
   `appsscript.json` with the one from this folder.

   *Or with [clasp](https://github.com/google/clasp):*
   `cd apps-script/spares && clasp create --type standalone --title "Spare Management backend" && clasp push`

4. In `Config.gs`, set `OWNER_EMAIL` to the approver's email (the person in
   the Amitabha seat). Check `HOUSE_MAIL` and `MAIL_FROM_NAME`.

### 2. Run setup

In the editor's function menu choose **setup** → **Run**. Google asks for
permission the first time:

| Permission | Why |
|---|---|
| See, edit, create Google Sheets | the data spreadsheet and the Sheet copy |
| See, edit, create Drive files | photos, backups |
| Gmail (read, compose, send) | creating drafts for hand-off notes. Google has no narrower scope for drafts |
| Send email as you | sending hand-off notes and sign-in details |
| Connect to an external service | the Claude reader (only if you set an API key) |
| Run when you're not present | the daily backup |

If Google shows *"Google hasn't verified this app"*, that's normal for your own
script. Choose **Advanced → Go to Spare Management backend (unsafe)**.

Open **Execution log**. It shows the data spreadsheet's link and a line like:

```
Owner account created: amitabha@yourcompany.com
ONE-TIME PASSWORD: sgPN26TN2LRu   (you will be asked to change it at first sign-in)
```

Keep that password for step 5. setup() is safe to run again: it only creates
what's missing and never resets a password.

Then choose **installTriggers** → **Run** once. This turns on a daily backup of
the data spreadsheet at about 07:00 (the last 30 copies are kept) and a weekly
clean-up.

### 3. Deploy the web app

**Deploy → New deployment → Select type: Web app**

- **Execute as:** Me
- **Who has access:** Anyone

**Anyone** is required. The page calls the script from the browser, so it
can't depend on each person being signed into Google. It isn't open access:
every request except the health check needs a personal sign-in token, and the
script refuses anything without one.

Copy the **Web app URL**, which ends in `/exec`. To check it, open
`<that URL>?action=health` in a browser. It should show
`"service":"spare-management"` and `"configured":true`.

> **After changing any .gs file**, use **Deploy → Manage deployments → ✏️ →
> Version: New version → Deploy**. That keeps the same URL. *New deployment*
> would create a different URL.

### 4. Put the register where people can open it

Open `modules/spares/config.js` and paste the URL:

```js
window.SPM_CONFIG = { apiUrl: "https://script.google.com/macros/s/…/exec", pollSeconds: 20 };
```

Then host the `modules/spares/` folder (`index.html`, `config.js`, `lib/`)
anywhere that serves static files:

- **Netlify / Cloudflare Pages / Vercel** — drag the folder in, or connect this repo with `modules/spares` as the publish directory.
- **Your own web server** — copy the folder under any path.
- **GitHub Pages** — needs a public repository, or a paid plan for a private one.
- **No hosting at all** — the files can be opened straight from a shared
  folder or a USB stick (`file://`). Good for a trial; a hosted address is
  easier to bookmark on the floor's tablets.

If `apiUrl` is left empty, the register asks for the URL on first open. Each
browser then remembers it.

### 5. First sign-in and adding the team

1. Open the register and sign in as `OWNER_EMAIL` with the one-time password.
   Choose your own password.
2. Click your name (top right) → **Manage access** → **Add a person** for each
   member of the team. Pick their seat. Tick *email the sign-in details* to mail
   them their one-time password, or read it off the screen. It's shown once.
3. **Team & e-mail**: fill in each seat's mail address so hand-off notes reach
   the right inbox.

| Seat | Who | Their steps |
|---|---|---|
| `kabita` | Customer Relationship Manager | raises indents, clears dispatch |
| `amitabha` | Planning & Production Head | approves and releases — **the approver** |
| `souvik` | Assistant Planning Head | assembly build |
| `dipu` | Inventory Head | issues, packs, calls for dispatch |
| `ranadeep` | Pre-Dispatch Inspection Head | pre-dispatch inspection |
| `viewer` | anyone else | read only |

### 6. Optional: reading screenshots and PDFs with Claude

Excel, CSV, PDFs with selectable text and pasted lists are read by the
register's own reader with no setup. Claude is needed only to read a **photo
or screenshot** of a requirement list, or to pick line items out of messy text.

1. Get an API key at <https://platform.claude.com> (*API keys*).
2. Apps Script → **Project Settings → Script Properties → Add property**:
   `ANTHROPIC_API_KEY` = the key.

The key stays on the server and the page never sees it. Only accounts that can
edit can use the reader. It uses `claude-opus-5-5` at low effort and is billed
to that API account. Without the key, the intake screen says screenshot reading
is unavailable and everything else works.

---

## Launch checklist

- [ ] `OWNER_EMAIL` set to the approver; `setup()` and `installTriggers()` run
- [ ] Web app deployed **Execute as: Me**, **Anyone**; `?action=health` says `configured: true`
- [ ] `config.js` has the `/exec` URL; register hosted and opens
- [ ] Owner signed in and replaced the one-time password
- [ ] Every team member added in the right seat; each has signed in once
- [ ] Team & e-mail addresses filled in; one hand-off mail drafted and checked
- [ ] Test indent raised by Kabita → approved by the approver → visible to Dipu/Souvik → archived
- [ ] Someone other than the approver tries to approve: the button isn't offered, and the server would refuse it anyway
- [ ] The data spreadsheet and the photo and backup folders are **not shared** with anyone who shouldn't edit them directly
- [ ] (Optional) `ANTHROPIC_API_KEY` set; a screenshot read once

## Support runbook

| Situation | What to do |
|---|---|
| Someone forgot their password | Owner: *Manage access* → **New password** next to their name. They get a new one-time password. |
| The owner forgot their password | In the Apps Script editor run **resetOwnerPassword**. The new one-time password is in the execution log. |
| A person leaves | *Manage access* → set **Disabled** (keeps their name in history) or **Remove**. They're signed out immediately. |
| "Could not reach the backend" | Check the internet connection, then open `<url>?action=health`. If that fails, check the deployment still exists (Deploy → Manage deployments). |
| "The backend asked for a Google sign-in" | The deployment's access isn't **Anyone**. Edit the deployment and set it. |
| "The register is busy" | Two saves collided and one waited more than 25 s. Rare; press the button again. |
| Changes from others appear slowly | They arrive within `pollSeconds` (default 20). Switching to the tab also checks at once. |
| A daily quota message | Gmail sending is limited per Google account (about 100 recipients a day on a free account, 1,500 on Workspace). Use *Draft* rather than *Send* when it's tight. |
| Restore from a backup | The *— backups* folder has a dated copy of the data spreadsheet for each of the last 30 days. In the script's *Project Settings → Script Properties*, set `SHEET_ID` to the copy's ID (from its URL), then ask everyone to reload the register. No redeploy is needed. |
| Export everything | *Export master sheet* in the register (Excel). The data spreadsheet itself can also be downloaded, but its rows are JSON for the store, not a report. |

**Don't edit the data tabs by hand.** Each row is a document stored as JSON
split across cells, and a hand edit can corrupt it. Use the register, or
restore a backup.

### Limits worth knowing

- Apps Script handles one write at a time (the script lock), and each request
  takes roughly 0.5–2 s. That's comfortable for a department of a few dozen
  people. It isn't built for hundreds of people saving at once.
- Each open register makes one small request every `pollSeconds`. Hidden tabs
  make none.
- Photos are resized in the browser before upload and stored as files in Drive.
  A photo over 8 MB after resizing is refused.

## Trying it without Google

```bash
node apps-script/spares/dev/emulator.js
```

That runs the real `.gs` files over in-memory stand-ins for Sheets, Drive and
Gmail, and prints a register address, an API address and an owner one-time
password. Data is gone when you stop it.

```bash
node apps-script/spares/dev/test.js
```

The 28 backend tests: sign-in, seat rules, sync, large indents, photos, mail,
Sheet copy, reader.

```bash
node apps-script/spares/dev/e2e.js
node apps-script/spares/dev/e2e-readymade.js
```

The end-to-end run: the real register in Chromium against the emulator, as the
owner and Kabita at once. Needs Playwright.

What this doesn't prove is the Google side itself: the live Sheets/Drive/Gmail
services, quotas and the deployment's network path. Run the launch checklist
once against the real deployment.

### This computer only

On first open the register also offers **This computer only**: no sign-in,
nothing shared, records kept in the browser. It's for a trial on one machine.
The data stays in that browser and is lost if its storage is cleared. Download
a copy from the account menu before switching to the shared register.
