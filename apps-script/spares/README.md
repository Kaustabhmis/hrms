# Spare Management — Apps Script backend

The server side of `modules/spares/`. Paste these files into a Google Apps
Script project, run `setup()`, and deploy it as a web app.

| File | What it does |
|---|---|
| `Config.gs` | The settings to fill in (owner email, house mail address) |
| `Code.gs` | The web app entry point (`doGet`, `doPost`) and request routing |
| `Auth.gs` | Accounts, password hashing, sign-in tokens, access management |
| `Store.gs` | The document store on Google Sheets + Drive, and the seat rules |
| `Services.gs` | Gmail, the Sheet copy, the Claude reader, setup, backups |
| `appsscript.json` | Manifest: permissions and web app settings |
| `dev/` | Node emulator and tests — not part of the Apps Script project |

The full launch steps, checklist and support runbook are in
[`modules/spares/README.md`](../../modules/spares/README.md).
