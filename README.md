# MAX ERP — Dynamic Engineers Pvt. Ltd.

One ERP made of three modules. **Kitting 360 is the master**: it owns the item
master, the BOMs, the live stock and the vendor master, and every other module
reads from it rather than keeping its own copy.

| Module | Path | What it does |
|---|---|---|
| ⭐ **Kitting 360** (master, inside MAX ERP) | `modules/kitting360/` | Item master (581 items), 117 fan-model BOMs, live inventory, GRN in (with verification), dispatch out (BOM backflush), full-kitting, week plan, forecast, buffers, stoppages |
| 🏭 **MAX ERP** | `modules/erp/` | The one program: all Kitting 360 screens in its menu, plus the ERPNext-style document flow: buying, selling, work orders, payments, GST, general ledger and financial reports |
| 👥 **HRMS & Payroll** | `modules/hrms/` | Core HR, attendance, payroll, statutory compliance (documented further down) |

## Layout

```
index.html                  MAX ERP launcher — Kitting 360 first, as the master
modules/shared/maxdb.js     The one database every module shares (IndexedDB)
modules/kitting360/         Kitting 360, unchanged apart from two lines (below)
  index.html, data.json     app + master data (items, BOMs, IMS stock base)
  im*.json, photoplan.json  item-master history and the example week plan
modules/erp/                ERP: index.html + erp.js
modules/hrms/index.html     The HRMS & Payroll module
tools/essl-sync/            Pulls punches out of the eSSL MySQL into a CSV the
                            module's eSSL importer reads
```

## Running it

The modules load their data with `fetch`, so serve the repo root over HTTP
rather than opening the files directly:

```
python3 -m http.server 8080
# then visit http://localhost:8080/
```

## MAX ERP — how Kitting 360 and the ERP fit together

### On the shared database (the DEPL portal's Supabase project)

MAX ERP runs on the Supabase project the DEPL portal already uses ("Skill
Matrix", `nmoajpbkcvcxuplojhtp`, Sydney). Everyone signed in works on the same
records, live. It replaces the earlier "MAX ERP (old)" at `/modules/erp/`.

| What | How |
|---|---|
| Sign-in | Supabase Auth — the same account as the DEPL portal; a portal session on the same site is reused. |
| Who may do what | `adm.users` + `app.has_perm('maxerp', view / add / admin)`, set per person in DEPL Admin (module **MAX ERP**). View-only people can read everything and change nothing; company settings need admin. |
| Items, BOMs, stock | Read live from the IMS tables (`public.ims_sku`, `ims_model`, `ims_bom`, `ims_inward`, `ims_consumption`) by `maxerp_master()`. Model ids are Kitting 360's own (`maxerp.model_map`; all 117 BOMs checked identical). |
| Stock movements | Receipts, deliveries and corrections made in MAX ERP or Kitting 360 go to `maxerp.stock_moves` (append-only). **Stock = IMS + these movements.** The IMS tables are only read, so the IMS import is untouched. |
| Documents | Every record in `maxerp.docs`, written only by `maxerp_apply()`, which applies a whole posting (document + stock + ledger) in one transaction and writes `maxerp.audit`. |
| Numbers | The company series via `app.next_code`: `SO/DEPL/26-27/0001`, `PO/…`, `GRN/…`, `DSP/…`, `IND/…`, `SINV`, `PINV`, `PAY`, `JV`, `WO`. A MAX ERP PO and a Kraya PO share one PO sequence. |
| Live | Supabase Realtime on `maxerp.docs` and `maxerp.stock_moves`. |

Files: `modules/shared/maxerp-config.js` (project URL + public key),
`modules/shared/vendor/supabase.js` (the portal's client), `modules/shared/maxdb-remote.js`
(the database store); SQL in `supabase/maxerp/`. Without `maxerp-config.js` MAX
ERP falls back to this-browser-only mode, which the shareable sample uses.

**One place to enter stock: MAX ERP.** The IMS is frozen at a cut-over (3 Dec
2026, 18:19 IST, in `maxerp.config`). Stock = the IMS as it stood then + every
movement entered in MAX ERP (Purchase Receipts, Delivery Notes, Kitting 360 GRN,
Dispatch and Stock Correction, Jobber, LabQC rejections). Anything added to the
IMS tables later — a sheet import, say — is ignored for stock and listed under
*Stock → IMS After Cut-over* (the dashboard warns when there is any), so nothing
is counted twice. Stores should stop entering movements in the IMS sheet. If
physical stock has moved since the last IMS import (28 Nov), count it and post
the differences through Stock Correction.

### One screen

max-erp.netlify.app opens MAX ERP; it is the whole system. The DEPL portal's
Gate, Masters and Users & Permissions open inside it (their own sidebar hidden,
`modules/shared/depl-embed.js` on the portal branch), HRMS and DomeBox are menu
links, and old portal addresses forward into MAX ERP. Kraya (the portal's
buying) is retired: buying is MAX ERP's Purchase Orders → Purchase Receipts →
Purchase Invoices, and Gate's "Make GRN" opens a new Purchase Receipt.

### Item master and BOM — the IMS_ERP sheet

The items, fans and BOM come from the **IMS** tab of the IMS_ERP Google Sheet
(fans across with their FG codes in row 3, items down with 11-digit codes,
quantity per fan in the cells; categories from the **Items** tab). They are kept
in the database (`maxerp.item`, `maxerp.fan`, `maxerp.bom`).

To update after editing the sheet: Google Sheets → File → Download → Microsoft
Excel (.xlsx), then MAX ERP → Setup → Master Data / Sync → **Choose downloaded
.xlsx** → check the counts → **Replace item master & BOM** (MAX ERP admin only).
Fans and BOM are replaced; items are updated, never deleted; stock is not touched.

Stock for these item codes is what is entered in MAX ERP (GRN, Dispatch, Stock
Correction, receipts, deliveries). With this master, zero stock means **out**
(the fan is short); only negative stock is flagged as a data error. Until the
first import, MAX ERP keeps serving the earlier IMS master.

### Reading bills and week-plan photos

Kitting 360's **Read invoice** (GRN tab) and **Auto-read** (week plan) send the
attached pages to the `maxerp-read` server function
(`supabase/functions/maxerp-read/`). That function checks the person is signed
in and has MAX ERP or Kitting 360 "add" rights (`maxerp_can_read_documents()`),
asks Claude (`claude-opus-5-5`) to read the pages, and returns the result, which
fills the GRN draft or the week-plan rows for review. Nothing is posted until
someone presses Post.

It needs one secret on the Supabase project: **Dashboard → Edge Functions →
Secrets → `ANTHROPIC_API_KEY`**. Without it the reader says "Photo reading is not
set up yet". If the main model declines or is unavailable, the request falls back
to another Claude model on Anthropic's side (server-side fallbacks are on).

### The rest of the DEPL suite, inside MAX ERP

The seven modules the portal listed as "coming" are now menu groups in MAX ERP
(`modules/erp/suite/`), each shown only to people who hold its key in DEPL
Admin. The database enforces the same keys on every read and write.

| Module (key) | What it does | Connected to |
|---|---|---|
| **Sampark** (`sampark`) | OEM delivery schedules (OSC series); schedule adherence (scheduled vs delivered, behind today); 14-day dispatch plan with a kitting check per line; customer statement | Makes the Sales Order from a schedule; measures Delivery Notes; kitting from Kitting 360 |
| **Jobber** (`jobber`) | Job work out challans (JWO) take stock out; receipts (JWI) bring it back, possibly as a processed item, with rejects; "with jobbers" list flags anything out over a year (GST ITC-04) and exports a CSV | Stock movements; suppliers as jobbers; printable returnable challan |
| **LabQC** (`qc`) | Inspection plans per item; incoming inspection (QCI) of every goods receipt — readings judged against limits, rejected quantity taken out of usable stock; supplier rejection rates; OEM lab tests (QCT: routine, type, pre-dispatch) | GRNs from Kitting 360 and Purchase Receipts; a passed test issues a test certificate in Doc |
| **Doc** (`doc`) | Controlled documents with revision history and review dates; test certificates (TC, printable) | Change requests in Badlav; lab tests |
| **ISO** (`iso`) | Instruments and calibration (history, next due); certificates and licences with expiry warnings; one "due & overdue" list | Assign any of them in DomeBox |
| **Badlav** (`chg`) | Change requests (CR): raise → approve/reject (Badlav **admin** only, enforced by the database) → implemented, with a dated history; Kitting 360's stock-corrections log | Documents reference their CR |
| **Tally** (`tally`) | Read-only mirror from Tally's XML export (Day Book, List of Accounts — UTF-16 files read as they are); day book, ledger balances (with Tally's own closing for comparison), Tally vs MAX ERP debtors/creditors reconciliation | Nothing is written to Tally; re-importing a period replaces, never duplicates |

Every suite record can be assigned in DomeBox, carries a company-series number
where it is a document, and follows Draft → Submitted → Cancelled where it moves
stock. Shared lookups are read-only: everyone in MAX ERP can see the party
masters, LabQC sees goods receipts, Badlav sees stock corrections. Sampark's
reports read Selling's orders and invoices, so Sampark users also need MAX ERP
view.

**Vendor Analysis** in Kitting 360 now reads the purchase history already in the
database (`public.expert_purchase_line`, last 90 days) after sign-in, through
`maxerp_purchase_history()`, instead of files on the website. SKUs are matched to
purchase items by Kitting 360's own map (`maxerp.sku_purchase_map`) plus exact
name matches.

SQL: `supabase/maxerp/20261203_maxerp_v2_suite_part1.sql` and `_part2.sql`.

### One software, one menu

Kitting 360 is not a separate program any more. MAX ERP (`modules/erp/`) has a
single menu, and every Kitting 360 screen is an entry in it, shown inside the
same page:

| Menu group | Kitting 360 screens | ERP screens |
|---|---|---|
| — | Kitting Dashboard | Dashboard |
| Planning | Full Kitting, Week Plan, 7-Day Forecast, Line Stoppages | Sales Demand vs Kitting, Work Orders, Material Requests |
| Buying | Vendor Analysis | Suppliers, Purchase Orders, Purchase Receipts, Purchase Invoices |
| Selling | — | Customers, Sales Orders, Delivery Notes, Sales Invoices, Price List & BOM Cost |
| Stock | Live Inventory, Item Master, Bill of Materials, GRN — Direct Material In, Dispatch — Direct Material Out, Stock Correction | Stock Valuation, Stock Movements |
| Accounts | — | Payments, Journals, Receivables, Payables, Ledger, Trial Balance, P&L, Balance Sheet, Registers |
| Setup | Master Data / Sync | Connections (HRMS, DomeBox), Company & Settings |

Where both did the same job, one entry remains and Kitting 360's screen wins:
the ERP's own *Items* page is gone (Item Master replaces it, and the valuation
rate moved to *Stock Valuation*). Kitting 360's direct GRN and dispatch stay
beside the ERP's Purchase Receipt and Delivery Note, because they are different
paths into the same stock: one direct, one against an order.

How: Kitting 360 runs in a frame that fills the main area, is loaded once and
kept alive, and hides its own sidebar and title bar when its frame is marked
`data-maxerp`. Opening `modules/kitting360/index.html` on its own forwards to
MAX ERP (`?standalone=1` bypasses that, for testing).

### One database, not two

Kitting 360 was written against a small document store (`doc(path).set/get`,
`collection(name).add/onSnapshot`). `modules/shared/maxdb.js` provides exactly
that interface, stored in the browser's IndexedDB, and both Kitting 360 and the
ERP use it. The only changes to Kitting 360 are a `<script>` tag that loads it
and two sidebar links (ERP, and back to the launcher). Opened inside claude.ai,
where the host already supplies a store, `maxdb.js` steps aside.

| Records | Owner | Written by the ERP as |
|---|---|---|
| `inv/<sku>` live stock | Kitting 360 | the same per-item record Kitting 360 writes |
| `grn`, `grnbills` material in | Kitting 360 | a **Purchase Receipt** (or Purchase Invoice with *Update stock*) |
| `dispatch` material out | Kitting 360 | a **Delivery Note** (or Sales Invoice with *Update stock*) — BOM backflush |
| `vendors` | Kitting 360 | a **Supplier** saved in the ERP |
| `erp_*` | ERP | orders, invoices, payments, journal entries, ledger |

Both directions are live: a GRN verified in Kitting 360 moves the stock figure
in an open ERP tab, and a delivery posted in the ERP shows in Kitting 360's
dispatch log. Postings are written in a single IndexedDB transaction, so a
document, its stock movement and its ledger entries land together or not at
all.

### The document flow (modelled on ERPNext)

```
Kitting 360 shortage / buffer ──► Material Request ──► Purchase Order ──► Purchase Receipt ──► Purchase Invoice ──► Payment
                                                                          (= Kitting 360 GRN)
Sales Order ──► Kitting check ──► Work Order
     └────────────────────────────► Delivery Note ──► Sales Invoice ──► Payment
                                    (= Kitting 360 dispatch, BOM backflush)
```

ERPNext was used as the reference for the document chain, naming series and
accounting model. **None of its code is included**: ERPNext is a Python/Frappe
server application under GPL-3.0, while MAX ERP is a browser application, so the
concepts were re-implemented here on Kitting 360's data.

- **Draft → Submitted → Cancelled.** Submitted documents cannot be edited, only
  cancelled. Cancelling reverses the stock and the ledger, and is refused while
  a later document (an invoice, a payment) still points at it.
- **Create ▾** on a submitted document makes the next one, carrying over only
  what is still open: you cannot receive more than was ordered, deliver more
  than was sold, or bill more than was ordered.
- **A Purchase Invoice bills only what has been received.** Without *Update
  stock* it needs a Purchase Receipt first; with it, the invoice is the receipt.
- **Demand vs Kitting** runs every open sales-order line through the Kitting 360
  engine, adds the demand together, and raises one Material Request for the
  shortage. The **buffer** panel applies Kitting 360's replenishment rule (red
  zone → top up to max).
- **Untrusted stock stays untrusted.** Kitting 360 treats zero or negative stock
  as IMS tracking drift and leaves it out of its verdict. The ERP does the same:
  those items are listed as *data issues*, never ordered automatically.
- **Work Orders do not move stock.** Kitting 360 deducts components when fans are
  dispatched, so a Work Order checks the kit and tracks production, and the
  Delivery Note does the deduction. Moving it to the Work Order would deduct
  everything twice.
- **Negative stock is allowed by default**, because Kitting 360 never blocks a
  dispatch. Turn it off in *Company & Settings* and a delivery that would take a
  component below zero is refused with the list of short items.
- **ERP receipts skip Kitting 360's GRN verification.** A Purchase Receipt comes
  from a submitted Purchase Order with agreed rates, so submitting it counts as
  the verification and is recorded under the submitter's name. GRNs entered in
  Kitting 360 itself still go through its verifier.

### Accounts

Perpetual inventory, as in ERPNext:

| Document | Debit | Credit |
|---|---|---|
| Purchase Receipt | Stock In Hand | Stock Received But Not Billed |
| Purchase Invoice | Stock Received But Not Billed (or Stock In Hand with *Update stock*), Input GST | Creditors |
| Delivery Note | Cost of Goods Sold (BOM × last purchase rate) | Stock In Hand |
| Sales Invoice | Debtors | Sales, Output GST |
| Payment | Bank / Cash or Creditors | Debtors or Bank / Cash |

GST splits into CGST + SGST when the party's GSTIN is in the company's state (or
the party has none) and IGST otherwise — set the company GSTIN in *Company &
Settings*. Reports: General Ledger, Trial Balance, Profit & Loss, Balance Sheet,
Receivables and Payables with ageing, Sales and Purchase Registers (GST
columns), Stock Balance and Stock Movements.

Valuation is the **last purchase rate** seen on any GRN (Kitting 360's or the
ERP's), with a manual starting rate per item under *Items*. Kitting 360's own
GRNs, dispatches and stock corrections move stock but post nothing to the
ledger, so journal the opening stock once, and expect *Stock In Hand* to differ
from the stock valuation by whatever Kitting 360 moved on its own.

### Connections — HRMS and DomeBox Lite

*Setup → Connections* links the ERP to the two systems already in use, through
each one's own sign-in (`modules/shared/connectors.js`). Neither system is
changed, and the ERP can do only what the signed-in account can do there.

| System | Address | Talks to |
|---|---|---|
| HRMS (BISCS HRMS Lite) | hrms.dynamicengineers.me | its Supabase function `…/functions/v1/api` |
| DomeBox Lite | task.dynamicengineers.me | its Apps Script `/exec` address, read from the site's `domebox-config.js` (*Find it*) |

| Link | What happens |
|---|---|
| HRMS payroll → Accounts | A month's payroll becomes one draft journal entry: Dr Salaries & Wages and Employer PF & ESI; Cr Salary, PF, ESI, Professional Tax and TDS payable, plus *Other Salary Deductions* for anything else HRMS deducted (advances, loans). Only totals cross over. A month cannot be posted twice. |
| HRMS people → DomeBox team | Active employees with an email, matched to the DomeBox team by email; the missing ones are added with department, designation and a starting password you give. DomeBox Lite holds 50 people. |
| HRMS leave → DomeBox | Approved leave for a month is recorded in DomeBox, so it is not scored as late work. Leave already there is skipped. |
| ERP documents → DomeBox tasks | *Assign in DomeBox* on a submitted document creates a task with its items and due date; the document lists the tasks sent from it. DomeBox's own rules decide who may assign to whom. |
| HRMS sign-in → operator | The operator name on ERP documents becomes the signed-in employee's name. |

Passwords are sent only to sign in and are never stored. Session tokens live
in `sessionStorage` and end when the tab closes, or when the server expires
them (DomeBox: 12 hours).

**One server setting to check when MAX ERP goes online.** The browser calls
each system from the ERP's own address. DomeBox (Apps Script) accepts that from
anywhere. The HRMS function must allow the ERP's address in its CORS
`Access-Control-Allow-Origin`; if it only allows hrms.dynamicengineers.me, the
HRMS card says it *could not be reached* — add the ERP's address (for example
`https://erp.dynamicengineers.me`) to the function's allowed origins.

### Sample data and the shareable sample

*Company & Settings → Sample data* wipes this browser's records and loads a
made-up month of trading: three customers, three suppliers, purchase and sales
orders, part-receipts, deliveries, an overdue invoice, payments, a work order
in progress and a Kitting 360 buffer request. Every sample document is posted
through the same rules as a real one, so the ledger balances and every status
is genuine. Parties, prices and rates are invented; items, BOMs and stock are
the real Kitting 360 master.

`tools/sample-artifact/build.py <dir>` packages the ERP and Kitting 360 as a
self-contained sample that loads that data on first open. Each viewer gets a
private copy in their own browser. The build leaves out the links to the
internal Google Sheets, and drops Print and Backup, which a sandboxed page
cannot use.

### Before relying on it

Everything lives in the browser's IndexedDB: **per browser, per computer.** Two
people on two machines do not see each other's documents. *Company & Settings →
Backup* downloads everything as one file and restores it elsewhere, so take one
regularly. There is no sign-in in the ERP yet; documents record the operator
name typed in the top bar. For a shared, multi-user deployment, move this store
to the Supabase backend the HRMS already uses (`supabase/`), with the same
collections as tables and the same posting rules running server-side.

---

# BISCS Enterprise HRMS & Payroll

The HRMS & Payroll module of MAX ERP. It runs with no backend and no build step;
without one, all state is held in the browser.

It opens on a sign-in screen. On a browser that has not run it before, sign in
as `mis@dynamicengineers.in` with `Biscs@Super2026` — the screen says as much —
and it will ask you to replace that password straight away. Everything after
that follows from the account, so read **Signing in, and who sees what** below.

The module lives at `modules/hrms/` because its sidebar carries a
`← Back to MAX ERP` link pointing at `../../index.html`, which is the launcher.

## Signing in, and who sees what

There is no role dropdown. The module opens on a **sign-in gate**, and the
account you sign in with decides everything after it — the role you hold, the
company whose data you see, and the modules that appear in the sidebar.

### The owner account

On first run in a browser the installation seeds one **super admin**:

| | |
|---|---|
| Email | `mis@dynamicengineers.in` |
| Password | `Biscs@Super2026` — the sign-in screen says so until it is changed |
| Holds | Every module of every company, plus the provider console |

The first sign-in refuses to go further without replacing that password. The
owner account cannot be deleted, demoted or suspended from inside the console,
so an installation can never be left with nobody able to administer it.

### Three gates, applied in order

1. **The account.** Sign-in is by email address. A wrong password and an unknown
   address give the same message, so the form does not leak which addresses
   exist; both are written to the provisioning log. A suspended account, or one
   attached to a closed company, is refused with the reason.
2. **The company licence.** Each company is issued a set of modules. A module
   the company does not hold does not exist for anyone in it — not in the
   sidebar, and not by calling `navigate()` from the console.
3. **The account's own grant.** A user's access is the company's licence
   narrowed to what their account is granted. A grant for something the company
   does not hold is never honoured: **the company licence is always the ceiling.**

On top of those, the role still decides which screens inside a module a person
may open — an HR admin and an employee both covered by *Time & Attendance* see
the attendance register and their own attendance respectively, never each
other's. Every one of these checks runs on navigation as well as on the menu,
so hiding a menu entry is not the only thing standing in the way.

> ⚠️ **This is entitlement, not security.** The module has no backend, so every
> check above runs in the browser and the registry lives in `localStorage`. The
> wrong screens are genuinely unreachable through the interface, but anyone who
> can open the developer console can change the rules. Put the same model behind
> a server before this holds anything that matters. See **Before you launch it**
> at the end of this file.

## The provider console

Visible only to a super admin, under **Provider Console** in the sidebar.

### Companies

Every organisation on the installation, each with its plan, status, seat count,
licence dates and the modules it holds. **Issue modules** opens the licensing
screen: tick and untick against the full catalog, or start from a plan preset —
**Starter**, **Professional** or **Enterprise** — and adjust from there. The plan
name changes itself to *Custom* as soon as the set stops matching a preset.

Dependencies are resolved for you. Issuing *Statutory & Tax* brings *Payroll
Engine* with it; withdrawing *Payroll Engine* withdraws everything that needs it
and says which. **Foundation** modules (Core HR, Employee Self-Service) are
always issued and cannot be unticked.

A company can be **Active**, **Suspended** or **Closed**. Suspending one drops
it to the foundation modules until it is reactivated, with a banner saying so on
every screen; closing it refuses sign-in for its accounts altogether. A licence
past its end date is flagged the same way, and one inside 30 days of expiry
warns.

**Open** switches the provider's view to that company. Each company keeps its own
copy of every HR collection under its own storage key, so switching tenant does
not show one company another's people, payroll or attendance. A newly created
company starts from the seeded demo dataset.

### Users & Access

Accounts are created per email address, against a company and a role — **HR
Admin**, **Manager**, **Employee (ESS)** or a further **Super Admin**. Each
account either:

- **follows the company licence** — the default, so a module issued to the
  company later reaches the account on its own; or
- **is hand-picked** — tick exactly what this person may open. Modules the
  company does not hold are greyed out and cannot be ticked.

Linking an account to an **employee record** is what makes the self-service
screens show that person's own attendance, leave and payslips. Passwords are set
by the provider when the account is created and can be reset from the same
screen; a new account is marked as still holding its issued password until the
holder replaces it, which the account list shows.

Passwords are stored salted and hashed — SHA-256 through WebCrypto where the
browser offers it, and a deterministic fallback where it does not, with each
record recording which was used. The plain text is never stored.

## Roles

Four, and only three of them control anything:

| Role | What it is |
|---|---|
| **Super Admin** | The provider. Companies, licences and every account on the installation. |
| **HR** | Runs HR inside one company — people, attendance, leave, payroll, settings. |
| **Admin** | The same control as HR. For a second administrator. |
| **Employee** | Self-service only. |

**There is no Manager rank.** Somebody with people reporting to them is an
employee who also approves, and that is read from the org chart rather than
granted: give an employee a direct report and the approval inbox appears; move
the report away and it goes. Accounts stored under the old model are migrated
on load, and the account list marks which employees also approve.

Verified: HR and Admin both reach 65 menu items and every control screen; an
employee with reports gets 24 items and the approval inbox but is refused the
directory, payroll, settings and the provider console; an employee without
reports gets 19 and no inbox.

### Module Catalog

The 29 issuable modules across five categories — Foundation, Time, Payroll,
Talent, Operations and Insight — with exactly which screens each one opens, what
it requires, and how many companies hold it. This is the same definition the
licensing screen and the sidebar read, so the catalog cannot drift from what is
actually enforced.

### Provisioning Log

Every licence change, account change, password reset, sign-in and refused
sign-in, with who did it and when — exportable to CSV, as are the licence
register and the access register.

### Seats

A company carries a licensed seat count. Adding an employee past it asks first
and flags the over-count on a banner, rather than silently letting a company
outgrow what it pays for.

## Backend

`supabase/` holds a PostgreSQL schema, row-level security and the module catalog
as migrations, and `modules/hrms/lib/supabase-adapter.js` connects the module to
it from **Settings → Backend**.

The point is not storage. It is that the three gates stop being decisions the
page makes and become decisions Postgres makes: an account that asks for another
company's employees gets an empty list, because the database will not return
them. Until then the module keeps everything in this browser, and says so.

See `supabase/README.md` for setup, what was verified against a real PostgreSQL
16, and what is deliberately not done yet.

## Audit

`docs/AUDIT.md` is an independent audit of the whole system — payroll
arithmetic, statutory figures, data integrity, the access model, password
handling, cross-site scripting and persistence — with the checks named so they
can be re-run. It found and fixed five defects, including taxable earnings that
never reached the tax calculation.

## Before you launch it

This is still a front-end module. Running it inside a company needs, at minimum:

1. **A backend.** Move the account registry, the licence model and every access
   check to a server. The client-side model here is the specification for it —
   the catalog, the dependency graph and the three gates map straight onto API
   authorisation — but it is not a substitute.
2. **Real authentication.** Single sign-on against your directory, or at least
   server-side password verification with rate limiting and session tokens.
3. **Real storage.** `localStorage` is per-browser and per-device: a payroll run
   saved on one machine does not exist on another, and clearing site data loses
   it.
4. **The statutory check** the payroll section already calls for — every rate,
   ceiling and slab verified against the Finance Act and the state rules in
   force, and the factory-return layouts signed off by a labour-law adviser.

## HR review changes (second pass)

Nine items raised by HR, and where each landed:

| # | Requirement | Where it lives |
|---|---|---|
| 1 | Employee calendar in dashboard | Command Center → **Employee Calendar** (month grid, prev/next/today) |
| 2 | Total count of present, absent etc. | Command Center + Universal Gateway → **Today's Attendance Snapshot** |
| 3 | No web check out | My Attendance → **Web Clock-Out** with session card and hours worked |
| 4 | No employee calendar found | ESS → **My Calendar** with own attendance, leave, holidays and month totals |
| 5 | Interview line up, interview, sorting, onboarding | ATS rebuilt as a 5-stage pipeline with scheduling, feedback and ATS→onboarding handover |
| 6 | Employee name in Today's Live Edge Logs | Gateway log now resolves ID → name, role, department, and check-in/out direction |
| 7 | Payslip needs industrial standard design | Full statutory payslip: letterhead, PF/ESIC codes, YTD columns, amount in words, employer contributions, print CSS |
| 8 | Auto appointment letter, only once HR unlocks | Letter Generator → **Appointment Letter**, gated behind an HR unlock toggle |
| 9 | ESIC needed in Statutory | Statutory Config → **ESIC** card + contribution register; ESIC flows through CTC, payroll and payslip |

### Notes on the statutory behaviour

ESIC follows the wage ceiling: only employees whose monthly gross is at or below
**₹21,000** are covered, at **0.75%** employee and **3.25%** employer share. Anyone
above the ceiling shows as *Above Ceiling* / *Exempt* rather than being charged.
The seed data includes one employee inside the ceiling (EMP-042, gross ₹20,000)
so the coverage path is visible, and two above it.

The demo works against a fixed date of **16-Apr-2026** (`DEMO_TODAY`) so the seeded
April calendar, attendance and payroll cycle line up. April is month 1 of
FY 2026-27, so payslip YTD columns equal the current month.

### Recruitment pipeline stages

`Sourced / Applied → Screening & Sorting → Interview Line-up → Interviewed → Offer & Onboarding`

Cards carry source, application date, expected CTC and screening score, and can be
sorted by score, application date or name. Scheduling an interview writes to the
**Scheduled Interviews** table; recording feedback sets the score and either advances
the candidate or rejects them. *Start Onboarding* pre-fills the onboarding form from
the candidate record and closes it once the employee is created.

## Payroll & salary process

The payroll engine is the core of the module. Nothing in it is randomised — every
figure derives from source data that can be inspected and changed.

### Six stages

| Stage | What it does | Source data |
|---|---|---|
| 1 · Period & Muster | Classifies every day of the period per employee | Holiday calendar, work week, leave ledger, recorded absences |
| 2 · Leave & LOP | Pro-rates each earning component by payable days | Muster from stage 1 |
| 3 · Variable Pay | Performance bonus, back-dated arrears, reimbursements | DomeBox task counts, salary revisions, queued expense claims |
| 4 · Statutory & Recovery | PF, ESIC, Professional Tax, TDS, loan EMI | `STAT_CONFIG`, tax declarations, loan schedules |
| 5 · Validation | Blocks execution on missing PAN/bank/ESIC number, negative net | The computed run |
| 6 · Execute | Locks the period, posts recoveries, generates outputs | — |

Executing a period stores the run, posts loan recoveries against each schedule,
marks queued reimbursements paid and closes pending arrears. **Reopen Period**
reverses all of that so a run can be corrected.

### Statutory calculations

- **Provident Fund** — 12% of earned basic, restricted to the ₹15,000 wage ceiling
  (so ₹1,800 for anyone above it). Employer share and EDLI shown separately.
- **ESIC** — 0.75% employee / 3.25% employer, only while monthly gross is at or
  below the ₹21,000 ceiling. Above it, employees are reported exempt.
- **Professional Tax** — state-wise monthly slabs, resolved from the employee's
  location (West Bengal, Maharashtra, Karnataka, plus a default).
- **TDS** — full slab computation under both regimes, with standard deduction,
  Chapter VI-A deductions (old regime only), section 87A rebate, surcharge tiers
  and 4% cess. Monthly TDS spreads the remaining annual liability over the months
  left in the financial year, net of tax already deducted in executed runs.
- **Gratuity** — 15/26 × last drawn basic × completed years, five-year minimum,
  ₹20 lakh cap.
- **Leave encashment** — (Basic + HRA) / 30 × earned-leave balance.

> ⚠️ **Verify the slabs before production use.** Every rate, ceiling and slab lives
> in `STAT_CONFIG` at the top of the script. They reflect the structure of Indian
> payroll but must be checked against the Finance Act and state rules in force for
> your assessment year.

### Generated files

All of these download as real files built from the executed run, not placeholders:
bank NEFT file, salary register, GL journal (which balances and says so if it does
not), PF ECR in EPFO's `#~#` format, ESIC return and challan, Form 24Q data,
state-wise PT report, leave register, F&F settlement statement, audit trail, and
every report in the Report Centre that has a data source behind it. A report with
no data source says so instead of pretending to download.

## Enterprise HRMS capabilities

These are the category-standard capabilities the established Indian HRMS products
are known for — Darwinbox's configurable workflow engine and journeys, Keka's
attendance policy engine and continuous-feedback model, factoHR's statutory
depth. They are implemented from HRMS domain knowledge as generic capabilities;
no vendor code, UI, or proprietary content is reproduced.

### Notice board

HR publishes official notices — a sudden work notice, a declared holiday, an
urgent activity — to a targeted audience, and can see exactly who has read and
acknowledged each one.

- **Categories** — Holiday Declaration, Urgent Activity, Work Notice, Policy /
  Circular, General Announcement. **Priorities** — Urgent, High, Normal.
- **Targeting** — everyone, specific departments, specific locations, or named
  individuals. The audience resolves at read time against the current employee
  list, and the composer shows live how many people a notice will reach and names
  them, refusing to publish to an audience that matches nobody.
- **Acknowledgement** — a notice can require one. Unacknowledged urgent notices
  show as a red banner on *every* screen until actioned, so a sudden roster
  change cannot be quietly missed. The sidebar carries an unread count.
- **Tracking** — per-notice read and acknowledgement progress, a per-employee
  table of who is outstanding, a reminder action that names them, and a CSV
  register with the full per-employee trail.
- **Lifecycle** — pin to top, effective and expiry dates (expired notices grey
  out rather than vanish), edit, archive, republish, delete.

**A holiday declaration is not just an announcement.** Publishing one writes the
date to the holiday calendar, which the attendance muster reads — so payable days
change and the payroll figures move with it. If the affected period has already
been executed the composer says so and tells you to reopen it. Archiving or
deleting the notice removes the holiday again. Verified: declaring 22 April took
one employee's present days from 18 to 17 and holidays counted from 3 to 4, and
archiving reverted both.

### Configurable approval workflow engine

Every employee request routes through a chain defined per request type, with an
SLA clock and an escalation path:

| Request type | Default chain | SLA | Auto-approve |
|---|---|---|---|
| Leave | Reporting Manager | 24h | — |
| Expense claim | Reporting Manager → Finance | 48h | ≤ ₹500 |
| Timesheet | Reporting Manager | 24h | — |
| Attendance regularisation | Reporting Manager | 24h | — |
| Comp-off credit | Reporting Manager | 24h | — |
| Travel request | Reporting Manager → Admin / Travel Desk | 48h | — |
| Increment proposal | Department Head → HR → CFO | 72h | — |
| Exit clearance | Manager → Finance → HR | 72h | — |

Only the final level commits the underlying record — the `commit*` / `discard*`
handlers are what the engine calls when a chain resolves, so the ledger and the
audit trail always agree with the chain. A level with no holder is skipped: an
employee with no reporting manager has that level dropped, and a chain that ends
up empty auto-clears. Breaching the SLA offers an **Escalate** action that
inserts the escalation level into the live chain. Chains, SLAs and auto-approval
limits are editable per type from **Approval Workflows**.

### Attendance policy engine

Shift timing with a grace window, late marks, half-day and short-day rules,
overtime and comp-off — all configurable, all feeding payroll:

- Late arrivals outside the grace window accumulate **late marks**; every N of
  them costs half a day, which reduces payable days in the payroll run.
- Overtime beyond a threshold is paid at an hourly rate with a monthly cap, and
  appears as a variable-pay line.
- **Regularisation requests** let an employee fix a missed punch or an off-site
  day; approval clears the recorded absence and reverses the loss of pay.
- **Comp-off** credits for working a week off or holiday, with an expiry window.
- Geo-fence radius is configured for the office location.

### Performance

- **Cascading goals** — company → department → individual, each with a weight.
  A parent's progress is the weighted roll-up of its children, so nothing is
  entered twice. Status is measured against the pace expected at this point in
  the cycle (On Track / At Risk / Off Track), not against a flat threshold.
- **Review cycle** — Self Appraisal → Manager Review → 360 Feedback →
  Calibration → Released, with each transition gated on the prior stage being
  complete.
- **Calibration** — final ratings set against a distribution guideline, with
  over-represented bands flagged and deviations from the suggested rating marked.
- **9-box grid** — placement derived from the calibrated rating and a goal-based
  potential score. Releasing a cycle populates it; nothing is hard-coded.
- **Continuous feedback**, **1-on-1s** with agendas and tracked action items, and
  **peer recognition** badges drawn against an annual recognition budget with a
  points leaderboard.

### Compensation planning

An increment cycle with a budget expressed as a percentage of the annual
wagebill. Proposals default to the rating guideline (5→12%, 4→9%, 3→6%, 2→3%),
budget consumption is tracked live and flagged when exceeded, salary grades carry
band minimum/midpoint/maximum with a **compa-ratio** per employee, and anything
above band maximum is called out. Approving a proposal through the increment
chain creates the salary revision — which then generates arrears if it is
back-dated.

### Employee lifecycle

- **Onboarding journeys** — a 12-task checklist across pre-joining, day one,
  week one and the 30/90-day milestones, each task with an owner and a due date
  anchored to the joining date. Started automatically for every new hire,
  including bulk imports and ATS conversions.
- **Exit clearance** — department-wise sign-off (Manager, IT, Finance, HR) that
  **blocks Full & Final** until complete. IT clearance refuses while assets are
  still assigned; Finance clearance warns while a loan balance is outstanding.
- **Probation & confirmation** — due dates computed from the joining date, with
  overdue and due-soon tracking, and confirmation decisions that surface goal
  attainment and the calibrated rating.

### People analytics

Eight charts built as inline SVG with no libraries: headcount trend, payroll cost
composition, headcount by department, tenure distribution, salary band position,
leave utilisation, exits by month, and a transparent attrition-risk score that
lists its own contributing factors rather than asserting a black-box number.
Every chart carries a hover tooltip and a **Show data table** toggle, and the
whole pack exports to CSV.

The categorical palette is the validated default order (blue, orange, aqua),
assigned in fixed order and never cycled. It was checked with the palette
validator: all checks pass on the lightness band, chroma floor, colour-vision
separation and normal-vision floor. The aqua slot sits below 3:1 contrast on
white, so every chart using it ships direct value labels *and* a table view as
the documented relief.

### Platform

- **Form 16 (Part B)** projection per employee with a side-by-side **regime
  comparison** and a one-click switch — showing exactly what the other regime
  would cost.
- **Helpdesk** with categories mapped to teams, priority multipliers on the SLA,
  assignment, and escalation on breach.
- **Expense policy** with per-category caps, a monthly cap per employee, and
  violations flagged to the approver rather than silently blocked.
- **Bulk import** — upload a CSV or Excel file (or paste CSV), every row validated
  (unknown manager, unknown grade, duplicate name, bad date, bad amount) before
  anything is written. See **Managing employees** below.
- **Employee 360° view** — one timeline per employee drawing on joining,
  revisions, loans, leave, expenses, recognition, feedback, 1-on-1s, assets,
  payroll runs, requests and exit.

## Choosing modules, and being told what it costs

Access is chosen in two places — the company licence (**Companies → Issue
modules**) and the individual account (**Users & Access**). Unticking is easy;
living with it is not, so the consequences are named before anything is saved.

- **Every module carries a plain sentence** about what stops working without it.
  Unticking one says so immediately, along with anything that went with it.
- **Some combinations are incoherent rather than merely smaller.** Payroll
  without attendance has no muster, so every working day is paid in full whether
  or not anyone turned up, and loss of pay can never arise. Payroll without
  leave leaves an absence with no explanation. Payroll without statutory runs
  salary with no PF, ESIC, PT or TDS. Leave or expenses without approval
  workflows clear themselves with nobody signing off. Thirteen such rules are
  checked, each with a suggestion and a one-click fix.
- **Saving does not ask "are you sure".** It lists the gaps, in plain words,
  and lets you save anyway if that is genuinely what you want.
- **On an account, the same gaps are told from that person's point of view** —
  "This employee cannot apply for leave at all, so any day off will be recorded
  as an unexplained absence" — including the modules the company holds that this
  account has not been given.

## Ad-hoc additions and deductions

Not everything that reaches a salary is a rule. **Payroll → Ad-hoc additions &
deductions** takes free lines against one employee for one period: an agreed
incentive, a canteen recovery, a festival bonus, a fine.

Each line is named by HR, and that name is what appears on the payslip — nothing
is folded into a lump the employee cannot account for. An addition can be marked
**taxable**, in which case it joins the gross and the TDS projection, or not, in
which case it is paid with salary the way a reimbursement is and left out of
taxable income. PF, ESIC and professional tax bases are **not** moved by these
lines: those are fixed by the salary structure.

Lines are scoped to one period, so nothing rides along into next month by
itself, and the period locks them once it is executed — reopen it to change
them. Every line carries a reason and lands on the audit trail.

> While adding this, a longer-standing gap came out: the TDS projection was
> built from the salary structure plus bonus and arrears only, so **overtime,
> leave encashment and the out-duty allowance were taxable earnings that never
> reached the tax calculation** — an under-deduction that would have left the
> employee with a bill. The projection now includes every taxable earning.

## Formulas

Some pay is not "a percentage of basic". **Settings → Payroll & CTC** carries a
formula engine for the rest.

**It is not `eval`.** An expression is tokenised, converted to postfix and
evaluated over a fixed set of named values, so a formula can only ever produce a
number — it cannot reach the page, the network, or any state it was not handed.
`alert(1)` is rejected as "ALERT() is not a function this engine knows".

Available values are the ones payroll actually has — `GROSS`, `EARNED_GROSS`,
`BASIC`, `HRA`, `PAYABLE_DAYS`, `LOP_DAYS`, `OVERTIME`, `PF_CEILING` and the
rest — with `MIN`, `MAX`, `ROUND`, `FLOOR`, `CEIL`, `ABS`, `IF`, `PRORATE` and
`SLAB` on top.

### Payroll components

A named line that applies every period to everyone, one department or one
person: a shift allowance as `ROUND(BASIC * 0.10)`, a canteen recovery as
`IF(PAYABLE_DAYS > 20, 600, 300)`. Each is checked against real employees **as
you type**, showing what three of them would actually be paid, so a mistake is
caught in the editor rather than in a payroll run. A component that fails at run
time is reported on the row, never silently paid as nothing.

Components can be taxable or not, exactly like the ad-hoc lines, and appear on
the payslip under their own names.

### Professional tax is now one of them

PT was a slab table walked in code, so changing a state's rule meant editing the
source. Each state is now a formula:

```
SLAB(GROSS, 10000, 0, 15000, 110, 25000, 130, 40000, 150, 200)
```

read as *at or below 10,000 pay nothing; at or below 15,000 pay 110; … past
every limit pay 200*. HR can edit a state, add one, or reset it to the shipped
slabs, and the table shows the deduction at five sample salaries as a check.

The defaults are generated from the slabs that were already shipping, and the
conversion was verified to produce **identical figures for every state at every
gross tested** — nobody's deduction moved on the day it went in. A formula that
fails falls back to the slab table and writes the failure to the audit trail; it
never silently becomes zero tax.

## Report Center

Eighteen reports across four categories, each one definition — name, what it
needs, and a build function returning columns and rows. The preview on screen,
the CSV download and the printed sheet all render from that single definition,
so what HR sees is exactly what the file and the print-out contain.

Pick a report, set the period, then **Download CSV** or **Print**. Printing opens
a print-formatted sheet with the establishment header, the form number, a
signature block for the manager and the occupier, and landscape page setup for
the wide registers.

### Attendance

| Report | Covers |
|---|---|
| Daily | One date, every employee — status, punches, hours, late by, and how the day was arrived at |
| Monthly | Present, paid leave, loss of pay, week offs, overtime, late marks, payable days, attendance % |
| Quarterly | Three months side by side with the quarter's payable days; months not yet run show a dash |
| Yearly | Twelve columns, year to date, with the year's payable days and attendance |
| Employee-wise | One employee day by day, with punches, the mark and its basis |
| Department-wise | One line per department — headcount, days worked, leave, LOP, attendance % |

### Salary & Wages

- **Salary & Wages Register (printable)** — the wage register in Form X shape:
  rate of wages, days paid, LOP, overtime hours, each earning, every deduction,
  net wages and a signature column, with the establishment, factory licence, PF
  and ESI codes in the header. Totals tie to the payroll run they came from.
- **Wage Slip** — the Form XI slip for one employee, with the amount in words.
- **Department-wise Wage Cost** — gross, deductions, net and employer
  contributions per department, and total cost.

A wage report will not invent figures: with no payroll run for the month it says
so and tells you to run the statutory stage first.

### Leave

- **Leave Report** — credited, availed and balance by type per employee, with
  LWP days and encashable value. Credited is what the disbursement ledger has
  actually posted, not the annual entitlement.
- **Leave Application Register** — every application in the period with dates,
  days, status and who actioned it.
- **Register of Leave with Wages** — the annual Form 20 register: days worked,
  leave to credit, dates taken, the rate and the wages paid for leave.

### Factory Returns

- **Register of Adult Workers** (Form 16) — name, parentage, sex, date of birth,
  age, nature of work, group, relay and dates of joining and leaving.
- **Muster Roll** (Form 17) — the month day by day for every worker with the
  monthly totals.
- **Overtime Register** (Form 24) — every day overtime was worked, the hours, the
  rate and what was paid.
- **Annual Return** (Form 21) — workers on roll, average employed daily, man-days
  worked, days the factory worked, overtime, leave with and without wages, leave
  wages paid on discharge, accidents and recruitment.
- **Half-Yearly Return** (Form 22) — the same figures month by month for the half.
- **Statutory Contribution Summary** — PF, EDLI, ESI, professional tax and TDS,
  employee and employer side, with the remittance total.

**Establishment Details** holds the particulars that head every register — name,
address, factory licence, PF, ESI and PT registrations, occupier, manager, nature
of work and normal working hours. Employee records carry the father's or
husband's name and date of birth the factory registers require; both are on the
edit form and both import from a spreadsheet.

> **Verify before filing.** The statutory layouts here are reconstructions of the
> West Bengal Factories Rules and the Minimum Wages Rules forms. The form numbers
> and column order are close enough to work from, but check them against the
> current Rules — and have a labour-law adviser sign them off — before anything
> goes to an inspector. The annual return's accident, occupational-disease,
> canteen and safety-committee figures are placeholders that must be replaced
> with the real ones, and the overtime register applies the flat rate configured
> in the attendance policy rather than twice each worker's ordinary rate.

## Clock in, clock out, and marking attendance by hand

### Clocking

A punch is a real record, not a screen state. **Clock In** and **Clock Out** on
**My Attendance** write to a punch log, and the day's punches roll up into the
single daily record that late marks, half days, overtime and the payroll muster
all read.

- **Several sessions a day** are allowed — out for a client call at eleven, back
  at two. Worked time is the sum of the closed pairs, not last-out minus
  first-in, so a long lunch is not paid as hours worked.
- Clocking in past the shift start plus the grace period says so and books a
  late mark. Clocking out short of the full-day hours says that too, and below
  the half-day threshold the day is counted as half.
- With the geo-fence on, a web punch has to say which location it was made from.
- Guards: no second clock-in while a session is open, no clock-out without one,
  and no punch earlier than the last one on the same day.
- The biometric simulator on the Universal Gateway writes through the same path,
  so a simulated device day is indistinguishable from a real one, and the
  gateway's live log and its end-of-day batch push read the same punches.

Everything downstream is derived rather than stored: today's Present / Late /
On Leave / Absent counters on the dashboard, the calendar, and the muster all
read the punch log, the leave ledger, approved duty days and any HR mark — so
they cannot disagree with each other or with the payslip.

### Geo-fencing — optional, and HR's call

Geo-fencing is off unless HR wants it, and nothing else in the module depends on
it. Four modes, set under **Universal Gateway → Geo-fencing**:

| Mode | What a punch does |
|---|---|
| **Off** | No location is asked for at all |
| **Record only** | Coordinates are kept with the punch, nothing is judged |
| **Warn and flag** | The employee is told and has to confirm; the punch is written and flagged |
| **Refuse the punch** | A punch outside the fence is not written at all |

Alongside the mode, HR sets:

- **Locations** — as many as needed, each with latitude, longitude, radius and its
  own on/off switch. A punch is inside when it falls within any active location's
  radius. Adding, editing, disabling and removing are all in the same card, and
  removing the last active location while punches are being refused asks first.
- **GPS slop** — metres allowed on top of the radius, capped at the accuracy the
  device actually reported, so a phone with a poor fix is not punished for it.
- **Clock-out too, or clock-in only.**
- **What happens with no location** — permission refused, no signal, or an old
  browser: allow the punch and flag it, or refuse it.
- **Exemptions** — whole departments, named individuals, and optionally anyone on
  an approved out-duty or outstation day, who by definition is not at the office.

The employee sees the verdict on the clocking card *before* punching, with a
**Check my location** button, and the same check runs again at the punch itself.
A refused punch never reaches the log; an allowed-but-outside punch carries its
coordinates, the nearest fence, the distance and the fix accuracy, and shows as
flagged on their own attendance log, on the gateway, in the attendance register
export and in the **Geo-fence Exception Report**.

Because a page opened straight from a file is usually refused a real fix, the
settings carry a **simulated position** for testing the fence without moving.
Every punch it produces is stamped as simulated, shows as such on the register
and in the exception report, and can never pass for a real device fix.

### HR-side manual attendance

**Attendance Register** shows the whole month as a grid — one cell per employee
per day, coloured by what the day actually is: present, absent, half day, work
from home, duty, leave or week off. A cell outlined in amber was set by HR; a
dashed cell is a present day with no punch captured behind it, which is a gap in
the device data rather than an absence. Payable days and loss of pay for each
employee sit at the end of every row.

- **Click any day** to set it by hand — present, half day, work from home, on
  duty or absent, or clear an override back to what the punches say. A reason is
  compulsory.
- **Enter Punch** types a whole punch pair for someone: pick the employee, the
  date and the in and out times, and the day is rebuilt from them, so late marks
  and overtime recompute exactly as if the reader had captured it. Any recorded
  absence for that day is cleared.
- **Bulk Mark** sets the same mark across a date range for one employee, a
  department or everyone. Week offs, holidays and days already covered by
  approved leave are skipped rather than overwritten.
- Half days cost half a payable day, absences a full one, and both flow straight
  into the next payroll run.

Every manual entry is listed underneath with who set it, what it was before,
and why, and the whole register — grid, punch log and manual entries — exports
to CSV.

## eSSL biometric import

Punches from eSSL devices (and the eTimeTrackLite software behind them) come in
under **Time & Attendance → eSSL Device Import**, which is its own licensable
module (`essl`).

An imported punch is written with the same `pushPunch` call a web clock-in
makes, and the day is rebuilt with the same `syncDailyFromPunches`. So late
marks, half days, overtime and the payroll muster all recompute from imported
punches exactly as they do from live ones — there is no separate "imported
attendance" that could disagree with the payslip.

### Three ways in

Two routes, and they end in the same place:

| Route | What it is |
|---|---|
| **Straight from the database** | The screen pulls punches out of the eSSL MySQL itself, through a small connector service. No file changes hands. |
| **A file, by hand** | The raw `.dat` / `.txt` off the device, or an eTimeTrackLite export as `.xls`, `.xlsx` or CSV — including the grouped **Log Records (Employee Wise)** report. |

Both feed the same preview, the same de-duplication and the same commit, so
nothing is written until you have looked at it — and a punch imported one way is
recognised if it arrives again the other way.

### Importing straight from the database

A browser cannot open a MySQL connection, so `tools/essl-sync/server.js` runs
beside the eSSL database and hands punches over HTTP. Start it there, put its
address and token into **eSSL Device Import → Import from the eSSL database**,
and **Test connection** reports the database, the table, the row count and how
far the HRMS has already taken. Then pull either:

- **everything new since the last pull** — the connector keeps a watermark, so
  this is the day-to-day action and never fetches the same punch twice;
- **a date range** — ignores the watermark, for re-taking a period after a
  correction. Safe, because punches already in the log are skipped;
- **everything in the database** — for the first load.

The watermark only moves **after** an import is committed, never at fetch time,
so a pull you discard can be pulled again.

```
cd tools/essl-sync
cp .env.example .env      # database details, then a service port and token
npm install
node server.js
```

Set `ESSL_SERVICE_TOKEN`: without it, anyone who can reach the port can read
your punch data. The service is read-only — every query is a `SELECT`, and the
database user needs nothing more than `SELECT`. Keep it on the LAN; it holds
database credentials and is not built to face the internet.

### Nothing is hard-coded to one layout

eTimeTrackLite has shipped several schemas and every site exports something
slightly different, so the importer detects rather than assumes:

- **Columns** are matched against a table of aliases (`UserId`, `EmployeeCode`,
  `AC-No`, `Badge Number`, `LogDate`, `AttDateTime`, `Direction`, `AttDirection`
  and others), and **every one is remappable** from a dropdown that shows the
  first value in each column. A file with no header row is read positionally as
  a raw device log.
- **The date format is decided once, from the whole file, not per row.**
  `01/02/2026` is either 1 February or 2 January and no single row can say
  which — so every stamp in the file is inspected, and a day past 12 anywhere
  settles it. When nothing settles it, the import says so plainly and reads it
  day-first (which is what eSSL writes in India) rather than guessing quietly.
  A file containing rows that only fit day-first *and* rows that only fit
  month-first is flagged as mixed. The format can always be set by hand.
- **Direction** comes from the device's own state code where there is one
  (ZKTeco numbering: 0 check-in, 1 check-out, 2 break-out, 3 break-in, 4 OT-in,
  5 OT-out) as well as the usual text forms. Where the device records no
  direction, the person's punches for that day are sorted and alternated from
  the first — which is what an in/out reader actually produces.

### Device ID → employee

A device knows people by an enrolment number, not by name. **Auto-match by
code** takes the digits out of each employee code (EMP-042 → 42), which is how
most eSSL enrolments are numbered; anything that clashes is left for a human.
Unmapped IDs found during an import are listed with a punch count and a button
to map each one, and their punches are **held back rather than guessed at**.

### What the preview tells you before you commit

Punches to be written, employee-days affected, punches already in the log,
unmapped device IDs, rows that cannot be read and why, and punches falling
outside someone's service dates — a punch dated before joining or after leaving
is skipped, not imported.

**Re-importing is safe.** eSSL exports overlap constantly, so every punch is
checked against the log on employee, date, time and direction, and one already
there is skipped. Re-importing the same file writes nothing.

Committing an import clears any *recorded absence* on a day the punches
disprove, and says how many. Every import is a numbered batch in the history
table, and **Undo** removes exactly the punches that batch wrote and rebuilds
those days from whatever is left.

### HR uploads the log book by hand

**Attendance Register → Upload eSSL Log Book**, or **eSSL Device Import** in the
sidebar. Both are open to any HR Admin account whose company holds the `essl`
module — no provider account needed. The shortcut on the register hides itself
where the module is not licensed.

#### The file route

#### The `.xls` eSSL actually exports is read directly

eSSL exports **Log Records (Employee Wise)** as a genuine legacy binary `.xls`
(an OLE compound file holding a BIFF8 workbook), not a spreadsheet dressed up
with that extension. The module reads it natively — the compound-file container
and the BIFF records that carry cell values are walked by hand, so there is
still no library and no upload to a server. Checked against a real 375 KB export:
all **2,543 rows across 15 sheets** come out identical to a reference reader.

The report runs over as many sheets as it needs, and **every sheet is read**, not
just the first. The employee importer reads `.xls` now too.

#### It is a grouped report, not a table

In this layout the employee is a **section heading** —
`Employee | LB0016 : Surajit Sarkar` — and the punch rows beneath it carry only a
timestamp and a device name. There is no employee column to map. The importer
detects the shape and carries the heading down the rows, pulling out employee
code, name, department, timestamp and device from the report structure. The
preview says when it has done this, and hides the column pickers, which mean
nothing in that layout.

Because the report names each person, **Match by name** resolves unmapped codes
against the directory in one click. In practice: import the employee master
first, then the log book, and the mapping largely does itself.

#### Repeat reads — the one that would have cost you money

eSSL readers commonly register the same finger **twice, a second or two apart**.
In the real export checked here, **594 of 1,249 consecutive punch pairs were
within two seconds of each other.**

That matters because direction is derived by alternating in/out. Left alone,
`09:16:45` and `09:16:46` become a complete work session of **one second**, and
the real 09:16 → 19:02 day disappears:

| | Worked hours across 781 employee-days |
|---|---|
| Alternating the raw reads | 3,921 |
| Collapsing repeat reads first | 5,176 |
| **Lost to loss-of-pay if unhandled** | **1,255 hours** |

So punches closer together than a set window are treated as one read. The window
is configurable (off, 5s, 30s, 1m, **2m default**, 5m) and the preview reports
how many reads were collapsed. The punch keeps a count of how many times it was
actually read.

#### Missing punches are named, not buried

After collapsing, an **odd number of reads** in a day means someone clocked in
and never out, or the reader missed one. Those days still import — the punch is
real — but the preview **lists them by employee and date** rather than letting
them become a quiet short day in payroll. Fix them on the Attendance Register,
or let the employee raise a Forgot Punch request.

### `tools/essl-sync` — CSV, where the HRMS cannot reach the database

Where the machine running the HRMS cannot reach the eSSL machine over the
network, the same tool writes the punches to a CSV to carry across by hand:

```
cd tools/essl-sync
cp .env.example .env      # then fill in host, user, password, database
npm install
node sync.js --probe      # list the tables and columns, write nothing
node sync.js              # pull new punches since the last run
node sync.js --full       # ignore the watermark and pull everything
```

**Run `--probe` first.** It prints the tables in the database and the columns in
the punch table, and names any configured column that is not actually there.
`DeviceLogs` with `DeviceLogId` / `UserId` / `LogDate` / `Direction` / `DeviceId`
is the common shape and the default, but it is not a promise — every table and
column name is an environment variable precisely because yours may differ.

The script keeps a **watermark** (the highest log id already pulled) in
`.watermark`, so each punch is fetched exactly once however often it runs — put
it on a cron job or Task Scheduler and it becomes an incremental feed. It writes
timestamps year-first so the importer never has to guess the date format.

Give it a **read-only MySQL user**; it only ever issues `SELECT`.

`sync.js` and `server.js` share `lib.js`, so the query, the schema settings and
the watermark behave identically whichever route you use.

## Attendance requests and the special powers console

Four request types cover the days an employee worked but the reader did not see.
Each has its own rules, all set by HR under **Attendance Requests**.

| Type | What it is for | Shipped rules |
|---|---|---|
| **Out Duty (OD)** | A day away from the base office — client visit, bank errand, site inspection | 6 days a month, 48 a year, max 3 in a row, field locations only, back-dated up to 3 days, ₹300/day |
| **Forgot Punch (FP)** | In office, but a punch did not register | 3 days a month, 18 a year, single day, office locations only, back-dated up to 7 days, in and out times required |
| **Outstation / Travelling Job (OS)** | A multi-day job in another city | 2 **requests** a month, 12 a year, up to 15 days each, field locations, travel reference required, manager then HR, ₹800/day |
| **Swipe Request (SW)** | No punch at all — dead card, failed reader | 2 days a month, 12 a year, single day, office locations only, back-dated up to 15 days |

### How many, and where from

Both are rules, not code. Per type HR sets:

- **How many** — a cap per month and per year, counted either in **days claimed** or
  in **requests raised**. A five-day outstation trip is one request but five days,
  and the unit decides which cap it consumes. Approved and pending count together,
  so nobody can queue their way past a limit.
- **Where from** — a list of company locations, each marked `office` or `field`.
  A type may additionally require the work to be **at an office** (forgot punch,
  swipe request) or **away from one** (out duty, outstation), and a request from
  any other location is refused.
- Longest single claim, back-dating window, how far ahead it may be raised, which
  fields are compulsory (times, place, reason, proof), the approval route
  (manager, manager then HR, or HR alone), whether it counts as present, and the
  per-day allowance.

The locations list itself is editable; removing a location removes it from every
type that allowed it.

### One engine, checked before and after

The employee sees the verdict in the form before submitting — days claimed,
allowance, and every refusal or warning. The approver sees the same verdict
re-run against current quotas and the calendar. Approval does real work:

- Out duty and outstation days are written to the muster as duty days, so a field
  day is never mistaken for an absence, and any recorded absence for that day is
  cleared — reversibly, so rejecting an approved request puts the absence back.
- Forgot punch and swipe requests write the missing attendance record, so late
  marks, half days and overtime all recompute from the real times.
- Allowances ride into the payroll run as a taxable earning, shown on the payslip
  as *Out Duty / Outstation Allowance*.

### The special powers console

Some days cannot be fixed within the rules — a request that is a fortnight too
late, an employee who has run out of out duty in a month when the work did not,
a transport strike nobody could punch through. HR and the super admin have a
console for exactly those, and it is deliberately awkward to reach:

- It is **not in the menu**. Typing `sudo` while signed in as HR prompts for the
  super admin passcode (`BISCS-OVERRIDE` by default, changeable from inside), and
  only a correct passcode reveals the console. A wrong attempt is audited.
- It is gated by role as well as by the lock, so it never appears for an employee,
  and locking it removes the entry again.

Once unlocked it can:

1. **Approve a refused request anyway** — the console lists exactly which pending
   requests the rules are refusing and what for. A justification is compulsory.
2. **Grant extra quota** — headroom above the cap for one employee on one type,
   per month or per year, expiring on its own.
3. **Credit special attendance** — mark days present for one employee, a whole
   department or everyone, with no request at all. Days already covered by
   approved leave are left alone rather than paid twice.
4. **Delegate the power** — hand it to somebody else for a fixed window, after
   which it lapses. It can be revoked early.

Every one of those, plus the unlock, the lock and a passcode change, is written to
the **Special Powers Register** with who, what, why and when, mirrored into the
main audit trail, and exportable to CSV. Grants can be reversed, and reversing an
attendance credit restores whatever it overwrote.

## Leave management and the leave rule set

Leave is defined in one place — the **rule set** on **Leave & Capacity
Management** — and everything else reads from it. The screen that shows a rule is
the screen that enforces it, so there is no second copy of the policy to drift.

### The rule set

Eight types ship configured: casual, sick, earned, compensatory off, maternity,
paternity, bereavement and leave without pay. Each carries its own rules, all
editable in place:

| Rule | What it controls |
|---|---|
| Entitlement and accrual | Days per year, credited monthly, once at year start, or only on the event |
| Eligibility | Gender, minimum service, and whether probation blocks the type |
| Application shape | Minimum per application, longest single spell, half-day permitted |
| Timing | Advance notice expected, and how far back an application may be dated |
| Documentation | What is required, and beyond how many days |
| Clubbing | Types that may not sit adjacent to one another |
| Year end | Carry forward and its cap, and whether the remainder lapses |
| Encashment | Encashable at all, in service, the yearly cap, and on exit |

Global rules sit above them: probation length, the sandwich rule (whether week
offs inside a spell are charged), whether a balance may go negative, whether a
shortfall is refused or granted unpaid, half days, the overlap check, and a
per-department capacity guard. **Blackout windows** freeze leave for named dates,
either refusing applications or only warning the approver.

Maternity leave is counted in calendar days regardless of the sandwich rule,
since that is how the statutory entitlement runs.

### One rule engine, three callers

Every application goes through the same evaluation — the employee applying, HR
applying on someone's behalf, and the approver re-checking at approval. The
employee sees the verdict in the apply form *before* submitting; the approver sees
the same verdict, re-run against today's balances and calendar, in the pending
queue. It checks eligibility, dates, overlap with existing leave, minimum and
maximum spell, notice and back-dating, blackouts, team capacity, documentation,
clubbing, and balance — returning refusals and warnings separately.

An approver may override a refusal; the override is written to the audit trail
with the rules it overrode.

**Balance shortfall** is handled by splitting rather than converting. Where a
spell runs past the balance, the paid days are taken first and the remainder is
written as a separate LWP record, so the payslip shows which dates were paid and
which were not.

### Disbursement

Leave is disbursed, not merely calculated. Every day an employee can take was
credited by a posting on the **disbursement ledger** — an opening balance, an
accrual run, an approved comp-off, an HR adjustment — and every day removed
without being taken is a negative posting. Balance is credits minus leave taken,
so any number on screen can be traced to the postings behind it.

- **Run Accrual** credits what each employee earned for a month. Joiners and
  leavers are pro-rated to the days actually served, probation-blocked types are
  skipped with the reason shown, and a period already credited is skipped rather
  than doubled — the run is safe to repeat. The preview lists every posting and
  every skip before anything is written.
- **Adjust Balance** posts a correction. It requires a reason, which stays on the
  ledger.
- **Year-End Close** works closing balances out to the last day of the financial
  year: each type carries forward up to its cap, the excess is encashed where the
  rule set allows and lapses otherwise, and encashment is queued for payroll.
  Postings are dated at the year end, so current balances do not move.
- **Encash Leave** raises an in-service payout, capped by both the balance and the
  type's yearly limit. Approving one removes the days from the balance and queues
  the money in the same action, so days and rupees cannot drift apart.

Encashment reaches payroll as a taxable earning in the variable pay stage. It is
deliberately not a PF, ESIC or professional tax wage, so it is added after the
statutory bases are worked out. Executing the run marks it paid; reopening the
period returns it to the queue.

Both the rule set and the full disbursement ledger export to CSV.

## Managing employees

Everything lives under **Core HR → Org Directory (SSOT)**. The directory has a
search box plus department and status filters, and shows grade, compa-ratio and
reporting manager alongside the usual columns. Rows missing a PAN, UAN or ESIC
number are flagged so statutory exports do not fail later.

### Add one at a time

**Add Employee** opens the onboarding form: identity, department, grade,
designation, date of joining, reporting manager, location, statutory IDs, bank
details, employment type and annual CTC. The salary structure is derived from
the global CTC structure as you type, so the monthly break-up is visible before
you save. The new employee is written to the directory, the leave ledger opens
with accrual pro-rated to the joining date, and the action is recorded in the
audit trail.

### Edit

**Edit** on any row opens the same fields pre-filled, with a live impact preview
of what changes. Two edits are treated as more than field updates:

- **Changing the CTC** offers to record a proper **salary revision** instead of
  silently rewriting pay. Choose an effective date; if it is in the past, arrears
  are calculated and picked up by the next payroll run.
- **Changing the reporting manager** is validated against the org chart — a
  change that would create a circular reporting line is refused.

### Delete

**Delete** first runs an integrity check and refuses to remove an employee who:

- has payslips in an executed payroll period,
- has an outstanding loan balance, or
- is the reporting manager for other employees.

When none of those apply, the dialog lists everything the delete will remove
(leave ledger, requests, timesheets, expenses, goals, reviews, documents,
letters, recognition, 1-on-1s and more across ~20 collections), releases any
assets back to inventory, and asks you to type the employee code to confirm.
Deletions are written to the audit trail.

### Bulk upload — CSV or Excel

**Import Employees** takes a `.csv`, `.xlsx` or `.xlsm` file by drag-and-drop or
file picker, or pasted CSV text if you would rather not use a file.

- **Excel is read natively** — the `.xlsx` is unzipped and parsed in the browser
  with no library and no upload to a server. Date cells stored as Excel serials
  are converted, and shared strings are resolved. If a browser is too old to
  provide `DecompressionStream`, the importer says so and asks for a CSV instead.
- **CSV parsing is RFC-4180** — quoted fields containing commas and newlines,
  escaped quotes, `,` or `;` delimiters (detected), and a UTF-8 BOM are all
  handled.
- **Headers are aliased**, so real spreadsheets usually map without any manual
  step: `Employee Name` → name, `Annual CTC` → ctc, `Date of Joining` → doj,
  `Reporting Manager` → manager, `Designation` → role, and so on. Amounts written
  as `₹6,00,000` are coerced to numbers. Unknown columns are ignored.
- **Every row is validated before anything is written**: unknown department,
  grade or manager, duplicate employee code or name, malformed date, non-numeric
  CTC. The preview shows exactly which rows will be created, which will update an
  existing employee, and which are rejected and why. Managers can be referenced by
  name, including managers defined earlier in the same file.
- **Import is create-or-update.** A row whose employee code already exists updates
  that record; blank cells leave the existing value untouched.

**Export Directory** writes a CSV in the same shape the importer reads, so a
round-trip — export, edit in Excel, re-import — works without reshaping columns.

## Modules wired to real state

| Module | Behaviour |
|---|---|
| Leave | Configurable rule set per type, accrual disbursed to a credit ledger, one rule engine shared by employee, HR and approver, shortfall split into paid and LWP records, year-end carry forward / lapse / encashment |
| Attendance | Clock in / out writing a real punch log, several sessions a day, rolled into the daily record that drives late marks, half days and overtime; muster from calendar + leave + duty days + HR marks |
| Attendance register | Month grid marked from punches, leave and duty days, clickable per day, with manual punch entry and bulk marking, all logged with a reason |
| Geo-fencing | Optional, HR-controlled: off, record, warn or refuse; any number of fenced locations with their own radius, GPS-slop tolerance, department and individual exemptions, and an exception report |
| Attendance requests | OD, forgot punch, outstation and swipe requests with per-type caps and allowed locations; approval writes duty days or rebuilds the punch record and pays the allowance |
| Special powers | Hidden, passcode-gated console for force approvals, quota grants, special attendance credits and delegation, all on their own register |
| Loans | Amortisation schedule, EMI capped at outstanding, recovery posted on payroll execution and reversed on reopen |
| Expenses | Pending → Approved → Queued for Payroll → Paid, reimbursed with salary as a non-taxable line |
| Salary revisions | Effective-dated, back-dated revisions accrue arrears picked up by the next run, impact preview before saving |
| Offboarding | Notice shortfall recovery, gratuity eligibility, leave encashment, loan settlement, asset recovery flags |
| Timesheets | ESS submission → manager approval → billable value at project rates and utilisation |
| Assets | Assign / return with custody history; assets held by exiting staff flagged for F&F |
| Manager inbox | Built from genuinely pending leave, expense and timesheet records; approving mutates the real ledger |
| Audit trail | Every execution, approval, master-data change and export, exportable to CSV |

Session state persists to browser `localStorage` via **Save** in the top bar,
under the open company's own key; **Reset** clears that company's HR data and
reloads the seeded demo, leaving companies, accounts and the provisioning log
alone.

## What the module covers

- **Email sign-in with per-account access** — no role switch; the account decides the role, the company and the modules. See **Signing in, and who sees what**.
- **Core HR** — org directory (SSOT), onboarding with auto-calculated salary structure,
  document centre & e-signatures, ATS kanban, org chart, announcement feed.
- **Time & attendance** — universal edge gateway (biometric punch simulator with
  offline-first batching), project timesheets, shift roster, leave management.
- **Payroll** — five-stage payroll engine (telemetry fetch → LOP → bonuses →
  statutory taxes → execute), payslip vault with printable statutory payslips,
  loans & advances, expense claims, statutory compliance exports (EPF, TDS, PT, ESIC),
  letter generator with HR-gated appointment letters.
- **Talent** — OKRs & 360 reviews, 9-box succession grid, exit & offboarding with F&F,
  learning modules, engagement/eNPS.
- **Intelligence** — DomeBox task-sync bridge, earned wage access, AI flight-risk
  predictor, WhatsApp zero-app assistant.
- **Reporting** — report centre spanning payroll, time, compliance, talent, ops,
  ATS, and audit registers.
- **Config** — multi-vertical architecture switch and a global CTC structure editor
  that drives onboarding previews and payroll runs.

## Settings

Every rule the system runs on sits behind one menu entry, **Settings**, in eight
sections:

| Section | What it holds |
|---|---|
| **Organisation** | Establishment details (the particulars heading every statutory register) and the vertical architecture |
| **Payroll & CTC** | The global CTC structure every onboarding preview and payroll run is built from |
| **Attendance** | Shift timing and grace, late marks, overtime, comp-off, geo-fencing and its locations, and the attendance-request rule set |
| **Leave** | The leave rule set and the global rules above it |
| **Expenses** | Per-category caps and the monthly cap per employee |
| **Approvals** | Approval chains, SLAs, escalation and auto-approval limits, plus the request register |
| **Devices & eSSL** | The connection to the eSSL attendance database, and which device ID belongs to whom |
| **Security** | Your own password, the appointment-letter lock and the special-powers state |

**The panels are not copies.** The real config cards are moved out of the
screens that used to carry them and re-parented into Settings at boot, keeping
their ids, their handlers and the render functions that fill them. So the leave
rule set in Settings is the same object the leave engine enforces — there is
still no second copy of a policy to drift out of step.

Sections follow the licence: a company without the payroll module has no
**Payroll & CTC** section, and asking for one it does not hold lands on the
first section it does. On a Starter licence the whole of Settings is four
sections.

**eSSL SQL setup lives here**, under *Devices & eSSL* — the connector address,
the token and **Test connection**, which reports the database, the table, the
row count and how far the HRMS has already taken. Pulling punches stays on the
**eSSL Device Import** screen, where the work happens; if no connection is set
up yet, that screen says so and links straight into this section.

## A menu that folds

The product is wide, so the menu is long. Rather than hiding screens, **every
group in the sidebar folds away** — click a heading to collapse it, and the
state is remembered in that browser. Navigating to a screen always opens the
group holding it, so a jump from code or from a link inside another screen never
leaves you looking at a collapsed menu. Groups whose every item is hidden by role
or licence hide themselves entirely.

## How the menu is arranged

Both the sidebar and the module catalog follow the employee lifecycle, and they
use the same grouping — so a licence maps onto what actually appears in the menu:

**Company → People → Hire & Onboard → Time & Attendance → Payroll &
Compensation → Statutory & Compliance → Talent & Exit → Approvals →
Analytics & Reports → Workplace → Intelligence → System**

A heading with nothing visible underneath hides itself, so a company licensed
for a handful of modules gets a short menu rather than a page of empty sections.

## Configuring the CTC structure

`ctcStructure` in the inline script defines earnings and deductions. Each component
has a calculation `type` of `% of Gross`, `% of Basic`, `Flat Amount`, or `Remainder`,
plus an optional `cap` for deductions. Components are resolved in that order, so
`Remainder` absorbs whatever gross is left. Edits made through
**Multi-Vertical Arch → Global CTC Structure Setup** apply immediately to onboarding
previews and to the next payroll run.

## Status

Front-end only — no backend and no build step. The module opens on the sign-in
gate; HR data is seeded in `employees`, `helpdeskTickets`, `essLeaveHistory` and
`essExpenseHistory`, and the account and licence registry lives under its own
`localStorage` key apart from tenant data. Downloads, API syncs and e-signature
flows are simulated with toasts. Read **Before you launch it** above before
putting this in front of a real company.

## Audit — 9 Dec 2026

What was checked: database security and performance advisors, the live site
(max-erp.netlify.app, every page and script answers, sign-in works, no script
errors), the HRMS and DomeBox links, and every test suite.

Fixed:

- **Old functions anyone could run.** 20 functions left from the first ERP build
  (`delete_demo_data`, `load_demo_data`, `user_emails`, `accept_order`, the
  `expert_*` importers …) had no permission check and could be called by any
  signed-in account. No screen uses them; only the server may run them now. Their
  data is untouched.
- `public.latest_scores` now reads with the viewer's rights; `app.today_ist`
  has a fixed search path; index on `maxerp.bom(item_code)`.
- **One item list.** Importing the IMS_ERP master now also adds its component
  codes that the Masters / Gate item list (`core.items`) does not have yet.
  Existing items there are never changed. (Fan FG codes are 13 digits; that list
  holds 11-digit codes only, so fans stay in MAX ERP.)
- **One party list.** MAX ERP's Suppliers and Customers now include the vendors
  and customers from Masters (`core.parties`, 1,065 vendors and 474 customers),
  marked "Masters". An edit saved in MAX ERP is kept on top of the shared record.
- **Vendor Analysis for the new codes.** Purchase history is now tied to the
  11-digit codes through the item links kept in Masters, and where the IMS_ERP
  item name is exactly a purchased item's name. Each new link made in Masters
  shows up at once.

Still to do by you: import the IMS_ERP sheet once (Setup → Master Data / Sync),
then enter opening stock for the new codes. Until then MAX ERP still runs on the
old IMS item codes, which do not match the codes in Gate and Masters.

## Adding a user by email

Setup → 🛡️ Users & Permissions → **＋ Add new user** (Admins and Directors only).
Type the email, name, department and role, choose how they sign in, tick the
modules, then press **Add user**. The login is made at once and switched on.

- **Sign in with Google** (default): nothing to share; they press *Sign in with
  Google* on max-erp.netlify.app with that email.
- **Email and a password I set now**: press *Make one* (or type 8+ characters).
  The password is shown once after saving; give it to them in person or by phone.
- Nothing is emailed. An email that already has a login opens that person instead.

How it works: the server function `admin-add-user` (supabase/functions) makes
the login with the service key, which never reaches a browser, then saves role
and modules through `adm.save_user` as the Admin who pressed the button — the
same rules and history as the Save button.

## Change my password

Bottom of the left menu → **🔑 Change my password** (everyone signed in, whatever
modules they have). Type the current password and the new one twice (8+
characters). People who only use *Sign in with Google* tick "I sign in with
Google and have no password yet" to set one.

**Forgot password?** on the sign-in screen e-mails a reset link. The link now
opens **Set a new password** in MAX ERP (before this fix it signed the person in
without asking for a new password).

## Suppliers — SRM (9 Dec 2026)

Supplier management like SAP SRM, inside MAX ERP (menu group **Suppliers — SRM**). Permission key **"Suppliers (SRM)"** (`srm`) in DEPL Admin → Users & Permissions.

| Screen | What it does |
|---|---|
| 🤝 Supplier Dashboard | Active suppliers, open PO lines and value, overdue deliveries, ASNs in transit, lots rejected (90 days), payables and overdue; blocked suppliers with open orders, certificates and audits due; best and lowest rated |
| 🏭 Supplier Profiles | Approval (Approved / Conditional / Under evaluation / **Blocked**, with reason and history), category, contact, WhatsApp, email, payment terms, ISO certificate and expiry, audits, service score, other spellings of the name |
| 🚚 ASN | Supplier dispatch against an open PO (MAX ERP or VMS): invoice, vehicle, LR, e-way bill, expected arrival. One click makes the Purchase Receipt (GRN); the ASN then shows Received. Old VMS-form ASNs are listed below |
| ⏳ Pending Orders | Every open PO line (MAX ERP + VMS) with in-transit, due date, days late, WhatsApp / email reminder, CSV |
| ⛔ Lot Rejections | LabQC rejections/deviations + IQC register FAIL / UNDER DEVIATION lots |
| 💳 Supplier Payments | Outstanding and overdue per supplier from purchase invoices |
| ⭐ Vendor Rating | Quality 40 % (lots passed, deviation = ½), Delivery 30 % (receipt vs PO Required-By, 2 days' grace), Price 20 % (lowest rate for the item ÷ supplier's rate), Service 10 % (profile score). Missing parts are left out and the rest re-weighted. A ≥ 90, B ≥ 75, C ≥ 60, else D |
| Supplier 360 | Everything about one supplier on one page |
| 📥 Import VMS / IQC | Download the VMS sheet and the IQC register as .xlsx and choose both. Reads tabs VENDOR, vms, PO, Report and DUMP. Existing profiles only get blanks filled; importing again replaces the VMS/IQC snapshot |

- **Blocked supplier:** a purchase order to them cannot be submitted (checked in MAX ERP's PO submit). Profiles are readable by everyone who opens MAX ERP, so the block applies to every buyer.
- Imported VENDOR rows also appear in MAX ERP's supplier list (they don't override an existing supplier).
- Database: `srm_sup`, `srm_asn` (series ASN), `srm_sync` in `maxerp.docs`; migrations `20261209_maxerp_v2_srm.sql`, `20261209_maxerp_v2_srm_sup_read.sql`.
- VMS lines count as open until the VMS sheet's Pending Qty is 0 or Status is Completed/Closed; due date is the PO date + 15 days (est.).

## IMS codes everywhere (9 Dec 2026)

The IMS_ERP master (sheet of 9 Dec 2026: 88 fans, 653 items, 9,875 BOM lines) is loaded in the database, so MAX ERP and Kitting 360 run on **IMS codes and IMS names**:

- **FG / fans:** the 13-digit IMS FG code (e.g. `1611180101402` 18" Wall Almonard(Cu)) is the fan's ID and FG code everywhere (pickers, BOM, Price List, Full Kitting, Sales, Work Orders, dispatch). An old FG-code mapping saved in a browser no longer overrides it.
- **Item master:** Kitting 360 → Item Master lists every IMS item (code, IMS name, UOM, category, fans it is used in, stock) with supplier/rate history where the item is linked to purchase history. CSV download.
- **Stock movements:** Stock → Stock Movements shows Code + the IMS name (not the name typed at the time) and UOM; dispatches show the FG code.
- **Stock:** counted in MAX ERP from the switch. The old IMS stock was **not** carried over (only 12 of 253 positive balances matched an IMS code, and 309 were negative). Enter opening stock from a physical count (Stock Correction). Zero stock now shows as out (red), not as a data error.
- To reload after changing the sheet: Kitting 360 → Data / Sync → Load IMS_ERP master (MAX ERP admin).


## Week Plan buffer and one code = one name (9 Dec 2026)

- **Week Plan / 7-Day Forecast:** with the IMS_ERP master, stock is counted. An item at 0 stock is out, so a fan that needs it is SHORT / BLOCKED. Negative stock counts as 0 and is flagged for Stock Correction. (Earlier, 0 was read as "not counted" and treated as unlimited.)
- **Buffer %** = stock ÷ Max level. IMS codes need their Max levels set (Kitting 360 → Buffer), or the buffer shows "—".
- **One code = one name:** the IMS_ERP master is the only source of item names. The shared item list (Gate, Masters) is synced to it on every master load (`maxerp.sync_core_items`, now an upsert; name limit 80 characters). Kitting 360 GRN and correction histories show the current master name for the code.


## TOC — Assembly is the drum (Goldratt, 9 Dec 2026)

Planning → **🎯 TOC — Assembly Drum** (Kitting 360 tab `toc`). The five focusing steps:

1. **Identify:** Assembly is the constraint. Capacity is set per unit (U1, U2/1, U2/2, U3 …) in standard fans per day.
2. **Exploit:** product mix by ₹ throughput per assembly slot. T = selling price − material (BOM × last verified GRN rate, or a typed figure); T per slot = T ÷ assembly time factor. T also feeds the 7-Day Forecast priority (new default "₹ per assembly slot") and the ₹ lost on stoppages.
3. **Subordinate (drum-buffer-rope):**
   - The Week Plan is the drum, now saved for everyone (`toc/week`).
   - Each order gets material only if the whole kit is there: RELEASE, otherwise HOLD.
   - The rope releases kits only for the next N plan dates.
   - Assembly buffer = full kits ready ÷ capacity in the rope window (red / yellow / green).
   - Material Max levels are sized from the drum: daily use at the plan mix × lead time × buffer factor, with one button to apply them.
4. **Elevate:** load over capacity per unit and date, with how many fans over.
5. **Repeat:** red items in the mix grouped by supplier, plus repeat stoppage causes.

Settings for everyone are kept in `toc/settings`. Week Plan shows assembly load per date; the Kitting dashboard leads with the drum.


## Audit and menu by plant flow (9 Dec 2026)

- **Menu sections follow the plant flow,** with the assembly drum first: Plan — Assembly Drum → Make — Assembly & Job Work → Buy — Suppliers (SRM) → Quality — LabQC → Stores — Stock → Sell — Customers & OEM → Accounts → Documents & Compliance → Setup & Masters → People & Tasks. Suite modules join the section their work belongs to (`NAV_SECTIONS` in `erp.js`). Click a section header to fold it; the section of the open screen always stays open.
- **One post at a time:** a dispatch of 800 fans had been posted 5 times in 45 seconds, because the button stayed live while about 150 stock writes ran. These now lock until saving finishes and ignore repeat clicks:
  - Kitting 360: Post dispatch, Submit GRN, Apply correction, Verify / Reject GRN.
  - ERP: Save / Submit.
  - Suite modules: Save / Submit.
- **Dispatch checks:**
  - Asks before posting the same bill + fan + qty again.
  - Warns when stock would go negative.
- **Audit results:**
  - All 76 menu screens and 10 new-document forms open with no errors.
  - Live data: no orphan BOM lines, codes or dispatches.
  - All 8 database functions open to signed-in users check permissions.


## Correcting posted GRNs and dispatches (10 Dec 2026)

- **Who:** anyone an Admin gives **Kitting 360 → edit** in Users & Permissions; Directors and Admins always can. The database refuses everyone else (`maxerp_apply`), apart from verifying or rejecting a *pending* GRN as before.
- **Dispatch** (Recent dispatches list, ✏️ / 🗑):
  - Delete puts the BOM consumption back into stock.
  - Edit (fan, qty, bill) moves stock by the difference.
- **GRN** (GRN register, ✏️ Edit / 🗑 Delete):
  - Delete takes a verified bill’s received qty back out of stock. Pending or rejected bills never added stock, so stock does not change.
  - Edit (lines, qty, rate, supplier, invoice) moves stock by the qty difference.
- **Records:**
  - Each correction is one transaction (stock + record) and is logged as stock moves with source "Correction" and a reference.
  - A corrected record keeps its original values (`orig`) and who / when.
  - Entries made by ERP documents are corrected by cancelling the Purchase Receipt / Delivery Note.

## BOM module and BOM Costing (Dec 2026)

**BOM — Bill of Materials** (Setup & Masters; DEPL Admin key `bom`):
- **🧩 BOM — Edit & New** lists every FG BOM from the IMS_ERP master. Open one to change quantities, add or remove items, or change the header (name, FG name, size, type, brand, config, status). Changed lines are highlighted before you save, and the save asks you to confirm the list of changes.
- **New BOM**: start blank, or open a BOM and use **Copy to new BOM**. The FG code must be the 13-digit IMS code.
- **🔩 BOM Items**: add an item (11-digit IMS code) or rename one. One code has one name everywhere.
- **🕘 BOM Change History**: every save is a revision, recording who, when, what changed and why. A deleted BOM keeps its last copy here.
- Permissions: `view` reads; `add` creates BOMs and items; `edit` changes them; `admin` deletes. The database checks all of these (`maxerp_bom_save`, `maxerp_bom_delete`, `maxerp_item_save`, `maxerp_bom_revs`, `maxerp_bom_fans`).
- From the next screen load, Kitting, Week Plan, TOC and dispatch consumption all use the saved BOM.
- ⚠️ Re-importing the IMS_ERP sheet (Kitting 360 → Data) replaces **all** BOMs with the sheet. Update the sheet as well, or stop re-importing.

**BOM Costing** is a separate module (Accounts; DEPL Admin key `bomcost`):
- **💰 per FG**: material cost per fan = Σ BOM qty × item rate. The view lists every FG with its cost and the number of items with no rate. Click an FG for its lines (biggest cost first, with the source of each rate) and a batch-quantity cost. CSV export is available.
- **🏷 Item Rates**: the rate used comes from, in order: the standard cost set here, then the last GRN / valuation rate, then the last PO rate. Type a standard rate in the table, or paste `code, rate, note` lines from Excel. Users with `add` can set rates; `view` users can only read.

## ASN with QR → GRN, and the new PO print (Dec 2026)

- **ASN print**: on a dispatched ASN, **🖨 Print / Download ASN** opens the ASN in the DEPL format, with a QR code; print it or save it as PDF.
- **🔗 Link for supplier** copies a no-login link, with an option to send it on WhatsApp. The supplier opens the link, prints the ASN and sends it with the material. The link carries a random 24-character token; the ASN number alone does not open the page without signing in.
- **Scan at the gate**: the QR opens **Stores → 📷 Receive ASN**. It also accepts a barcode scanner, a typed ASN number, or the phone camera where supported. Lines are matched to IMS items by code or exact name, and you pick the rest. Set the quantity actually received, then **Fill GRN**: Kitting 360 → GRN is filled in (supplier, GST, invoice, lines).
- **Approval**: quantity and rate can be edited in the GRN draft. **Submit** sends the GRN for verification, and stock moves only when the verifier approves. The GRN bill and its lines keep the ASN number, so the ASN shows **Received**, and scanning it again warns.
- **PO print** now follows the DEPL format:
  - company block (GSTIN, email, phone from Settings) and PO no / date / payment terms / schedule month;
  - vendor details, and lines with GST %;
  - totals, bill amount in words, terms and conditions (editable in Settings) and the signatory box.
- **Pop-ups**: every question and warning, including Kitting 360's dispatch / GRN warnings, is now a centred MAX ERP pop-up with a title and Cancel / Confirm buttons. The browser's own "max-erp.netlify.app says" box is no longer used.
- **Menu search**: the box at the top of the menu searches every module (press `/` to jump to it, Enter to open the first match, Esc to clear).
- **Menu sections**: hover a section title (›) to open its sub-modules in a flyout menu beside the sidebar. ⇕ folds or unfolds all sections.
- **GRN Read & scan editing**: each line in the GRN draft can be edited before **Submit** (item, quantity, rate), whether it came from a bill photo, an ASN scan or was entered by hand. Lines the photo read could not match stay in red for you to pick the item, and Submit waits until every line has an item and a quantity.

### Menu: sections open on click (Dec 2026)
- Every menu section is closed when you load the ERP or are on Home; only Home and the Kitting Dashboard show.
- Click a section name to open its sub-modules (the › arrow turns down); click it again to close it. Opening one section closes the other (accordion).
- The section of the page you are on stays open. Hover no longer opens a side menu. ⇕ closes all sections.
- Fix: a style rule had kept "folded" links visible; `nav a[hidden]` now really hides them.

### A4 printing for every document (Dec 2026)
- `modules/shared/a4print.js` turns any print into A4 pages. Used by every MAX ERP print (PO, GRN/Purchase Receipt, invoices, payments, journals, work orders, job-work challans, LabQC sheets, test certificates, customer statements) and by the supplier ASN page.
- Everything above the item table (logo, company, document no., party, shipping details) repeats at the top of every page; the table heading row repeats; rows continue on the next page with "…continued from page n".
- Totals, amount in words, terms and signatures print once, on the last page. If they do not fit, the last item row moves with them to a new page.
- Every page shows "Page x of n" and, on all but the last, "P.T.O. →". The item table is the one marked `data-a4-items` (else the table with most rows); row heights are measured, so wrapped descriptions are allowed for. Images are loaded before measuring.

### MAX ERP logo and favicon (Dec 2026)
- `modules/shared/brand/`: `maxerp-logo.svg` (full logo, sign-in screen), `maxerp-mark.svg` (sidebar), `favicon.svg`, `favicon-16/32/192/512.png`, `apple-touch-icon.png`, `favicon.ico` (also at the site root).
- Redrawn as vector from the supplied design. Company documents (PO, ASN) keep the Dynamic Engineers logo.

- Update: the logo and favicon are now cut straight from the supplied artwork (transparent PNG): `maxerp-logo.png`, `maxerp-mark.png`, `favicon-16/32/192.png`, `apple-touch-icon.png`, `favicon.ico`. The earlier SVG redraw was removed.

### Google sign-in check (Dec 2026)
- Google sign-in is off in Supabase (Authentication → Providers → Google), which made the button land on `{"msg":"Unsupported provider: provider is not enabled"}`.
- The portal now checks `/auth/v1/settings` before redirecting and shows "Google sign-in is not switched on yet…" instead; MAX ERP shows "Sign in with Google" only when Google is switched on. Nothing to change in code once it is enabled.

### Outside Google accounts (Dec 2026)
- Any Google account can sign in. A @dynamicengineers.in account is switched on at once (no modules until given); any other account is created switched off and waits for an Admin (database rule `adm.tg_auth_user_created`, kept on purpose).
- MAX ERP now shows clear screens with the email and a Sign out button: "Waiting for an Admin" (outside or not-yet-switched-on login), "Your login is switched off", and "No modules yet" (switched on, no MAX ERP module). `MAXDB.myAccount()` reads the person's own adm.users row to tell these apart.
- Google side: for non-company accounts the OAuth consent screen must be External and In production (Google Cloud → OAuth consent screen).

### Dashboard by role, modules and work (Dec 2026)
- Everyone lands on the Dashboard (menu entry for all), built from their own login: greeting with name and role, chips for each area they work in.
- **Needs your attention**: late sales orders, material requests not ordered, items in the red zone, GRN bills waiting for verification, goods receipts waiting for inspection (LabQC), overdue / due-soon / expired / in-transit / failed / rejected records of every suite module they can see, their own drafts to finish, and (Admins) new logins waiting to be switched on. Most urgent first.
- Tiles and one card per module with counts and status pills; "Start something" only lists what they may create; "Recent in your areas" only shows documents from their modules.
- Money figures (sales, receivable, payable, stock value, amounts, payments) only for DIRECTOR / ADMIN roles or MAX ERP admins.
- Code: `viewDashboard()` in erp.js (MOD_LABEL, ATTN, myModules, seesMoney); `MAXSUITE.qcPending()` shared with the LabQC page.


### Dashboard charts (2026-12-10)
The dashboard now has a **Charts** section, built for the person signed in like the rest of the dashboard:
- **Sales invoiced per month (₹, last 6 months)**: only for Directors, Admins and MAX ERP admins.
- **Fans still to deliver, by model**: for people who can see sales orders.
- **Stock items by buffer zone** and **Fans dispatched per month**: for stores / Kitting 360.
- **Records in your areas, by state** (needs attention / open / done): only the registers the person can open.

Charts are plain HTML bars with no library, so they work offline and in print. Hover or tab onto a bar to see its value. "See the numbers" opens the table behind each chart.

### One connected flow — every stage linked to the next (2026-12-15)
Every record now has a **Document flow** card. It shows the whole chain the record belongs to, stage by stage, with links and status, and the **next step** as a button.

- **Buying:** Material Request → Purchase Order → Shipping notice (ASN) → Goods receipt (Purchase Receipt or Kitting 360 GRN) → Inspection → Return to supplier → Purchase Invoice → Payment
- **Selling:** OEM schedule → Sales Order → Work Order → Kitting dispatch → Delivery Note → Lab test / certificate → Sales Invoice → Receipt
- **Also linked:** job work (challan → receipt) and change control (change request → controlled document)

New links:
- **PO → ASN:** "Shipping notice (ASN) for the supplier" fills the PO's pending lines.
- **Kitting 360 GRN → PO (booking):** a GRN received in Kitting 360 is booked on its PO as a Purchase Receipt. The PO comes from the ASN when there is one. The PO shows it received, the bill follows from it, and **stock is not added a second time** (`pr.grnBill`).
- **Kitting 360 dispatch → SO (booking):** booked as a Delivery Note. The SO shows it delivered and **components are not deducted a second time** (`dn.dispatchTs`).
- **To book on PO / SO** (Stores menu, plus a dashboard to-do) lists what is not yet booked. Kitting records from before 15-12-2026 without an ASN are treated as history.
- **Inspection → Return to Supplier (new, SRM):** opened from a rejected inspection. "Replacement" makes the quantity pending again on the PO; "Debit note" records what the supplier owes. Stock is not moved again, because the inspection already took the rejected quantity out.
- **Invoice → Payment:** "Record payment" / "Receive payment" on a submitted invoice, filled with the outstanding amount.
- **Sales Order → Work Order for any line:** previously always the first line. A Work Order with production offers the Delivery Note.
- **Other links:**
  - A Material Request raised from an SO or Work Order shortage remembers it (`mr.fromDoc`).
  - "Made from …" is now a link.
  - A Work Order's sales order is a link.
  - Edited Kitting GRNs keep their ASN.
- **Permissions:** the flow shows only records the person can open. A QC-only login sees no purchase documents.

### Bulk PO from Kitting — item first, supplier per item (2026-12-16)
**Buying → 🧠 Bulk PO from Kitting** (also on Demand vs Kitting and the dashboard).

- **The short items:** the list shows every item that is short for open sales orders and/or below its buffer (red zone → max). The quantity to order is net of what is already on open purchase orders. Shipping notices (ASN) on the way are shown with their invoice no., so nothing is ordered twice.
- **Click an item (e.g. Stator):**
  - **Who supplies it:** only the suppliers who have supplied that item, from GRNs and POs.
  - **Per supplier:** how many times, how much, their last price and date, last bill or PO, and any open PO or ASN they have for it now.
  - **Giving the order:** "Give all" sends the whole quantity to one supplier, or type quantities to split it.
  - **New supplier:** "Add another supplier" for a new source.
- **Making the POs:**
  - **POs to make:** builds one PO per supplier with every item given to them.
  - **Single supplier:** "Make PO" opens one draft for that supplier.
  - **Make all:** creates every draft at once, then **Submit all**.
  - **Blocked suppliers:** SRM-blocked suppliers are flagged and cannot be ordered from.
- **One-off orders:** a single PO without Kitting stays **New Purchase Order**.

### Step notifications: the next person is told (2026-12-16)
When someone finishes a stage, the people who do the next stage get a notification. It shows on the **🔔 bell** at the top of MAX ERP, in **"Waiting for you"** on the dashboard, and as a pop-up message.

- **Who gets it:** everyone who has the right for the next step today (e.g. QC → add for inspections). Admins don't keep any list of names.
  - The sender never gets their own notification.
  - Directors and Admins see all notifications.
- **Buying:**
  - **Material Request:** the buyer is told to make the PO.
  - **PO submitted:** SRM is told to send the ASN, and Stores that goods are coming.
  - **PO cancelled:** both are told.
  - **ASN dispatched:** Stores are told to receive it in GRN.
  - **Kitting GRN entered:** Stores are told to verify it.
  - **GRN verified:** QC is told to inspect, and the buyer to book it on the PO.
  - **Purchase Receipt:** the buyer is told to make the invoice. QC is told to inspect too, if the receipt didn't come from a Kitting GRN.
  - **Inspection with rejects:** SRM is told to return the goods. If nothing is rejected, Stores are told the item is free to use.
  - **Return:** a replacement tells Stores and SRM; a debit note tells Accounts.
  - **Purchase Invoice:** Accounts are told to pay.
- **Selling:**
  - **OEM schedule:** the Sales Order is to be made.
  - **Sales Order:** Work Orders are to be made, and Stores are told to kit and dispatch.
  - **Work Order released:** production is to be recorded.
  - **Production recorded:** the goods are to be delivered.
  - **Kitting dispatch:** it is to be booked on the SO.
  - **Delivery Note:** the Sales Invoice and the test certificate are to be made.
  - **Sales Invoice:** Accounts are told to receive payment.
- **Job work, quality and changes:**
  - **Job work challan:** the job is to be received back.
  - **Passed lab test:** the test certificate is to be issued.
  - **Change request:** an admin is told to decide. Once it is approved, the team implements it and updates the documents.
- **Reading them:**
  - **Opening one:** click it to open the record; it is then marked read for you only.
  - **Mark all read:** clears your list.
  - **Pop-up alerts:** "Pop-up alerts on this computer" shows them even while MAX ERP is in the background.
  - **Checking for new ones:** the bell checks every minute.
- **How it works:**
  - **Where they are stored:** the database (migration `0052_notifications.sql`), filtered by each person's rights. They are kept for 90 days.
  - **No repeats:** saving a record again does not send the notification again.
  - **When one is sent:** only when the record actually changes stage.
- **Email or WhatsApp:** these alerts would need a mail or WhatsApp provider. Its key goes into Supabase secrets, never into chat.

### One source: MAX ERP items and inventory — the inventory sheet is retired (2026-12-16)
The old IMS and its Google Sheets are no longer part of the system:
- **Inventory:** the inventory sheet and its IMS stock are gone.
- **Item master and BOM:** the IMS_ERP sheet and its .xlsx import are gone.
- **Inward:** the "Inward Material Sheet" is gone.

- **Items, fans and BOMs:** only MAX ERP's own item master. Add or change them in **Setup & Masters → BOM** (BOMs, Items, History). Kitting 360, buying, stock, costing and the ASN → GRN screen all read from it.
- **Stock:** only what is entered in MAX ERP: GRN receipts, issues, dispatches, deliveries and stock corrections. No IMS base figure is added any more.
  - Before the change, no MAX ERP item code had a non-zero IMS figure, so no stock number changed.
- **Removed from the screens:**
  - The "📊 Open Inventory Sheet" button.
  - The IMS_ERP sheet upload and the Data / Sync sheet links.
  - The "IMS After Cut-over" report.
  - The dashboard cut-over notes.
  - The "IMS" wording.
- **Database** (migration `0053_erp_only_inventory.sql`):
  - Stock and the master now come only from MAX ERP's tables (`maxerp.stock_moves`, `maxerp.item` / `fan` / `bom`).
  - The sheet import, the IMS report and the IMS stock functions are dropped.
  - The old `public.ims_*` tables are left untouched as history; nothing reads them.

### Bug check fixes (2026-12-16)
- **Kitting 360 rights:**
  - **Saving:** GRNs, verification, dispatches, stock corrections, max levels, item images and TOC settings used to be checked against "MAX ERP → add" only. "Kitting 360 → add" now also allows them, including posting stock.
  - **Reading:** "Kitting 360 → view" can now read these records.
  - **Unchanged:** editing or deleting a posted GRN or dispatch still needs "Kitting 360 → edit". Migration `0055_kitting_rights.sql`.
- **View-only people in Kitting 360:**
  - **Before:** they could fill a GRN or dispatch and were only refused when posting. Opening the dashboard or the TOC screen also tried to save in the background (stock snapshot, week plan); each such save was refused.
  - **Now:** they get "View only — ask an Admin" when they post, and no background save is attempted.
- **Notifications:**
  - **Sign-in required:** the notification functions could also be called without signing in (Supabase's default grants). They returned nothing, but are now closed to anyone not signed in (`0054_notify_no_anon.sql`).
  - **No lost notifications:** a notification queued just before closing the page is now sent rather than lost.

### Reports in every section (2026-12-18)
Every menu section now ends with its own **📊 Reports** page. Each page lists that section's reports, and also links to the report screens that already existed.

- **Every report has:** a date range (This month, Last month, 90 days, This FY, All), a search box, a totals row, ⬇ CSV download and 🖨 A4 print. Clicking a row opens the record.
- **Planning:** open demand by fan; Material Requests register.
- **Production:** Work Order status; production by fan; job work by jobber.
- **Buying:** purchases by supplier ₹; purchase order register; goods received by supplier; item purchase rates ₹; shipping notices (ASN).
- **Quality:** inspection summary by supplier (rejection %); inspection register; lab tests.
- **Stores:** GRN register; dispatch register; stock corrections; out of stock items; items not moved for 60 days.
- **Sales:** sales by customer ₹; pending sales orders (days late); dispatches by fan (month columns); sales invoice register ₹.
- **Accounts:** GST summary by month ₹; payments register ₹.
- **Documents:** change requests (days open); test certificates issued.
- **Master data:** items not in any BOM; BOM size per fan.
- **Who sees what:**
  - **By module right:** a report shows only to people with the right for the module it reads from. A section's Reports page appears when at least one of its reports does.
  - **Money:** reports marked ₹ and money columns (for example GRN value) show only to people who see money (MAX ERP admin, Director).
- **Built from:** `modules/erp/suite/reports.js`, using the records already loaded. Nothing new is stored.
