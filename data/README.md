# Festival data

**The live demo is Sundance 2027 in Boulder: see [`sundance-2027/`](sundance-2027/README.md).**

- **Sundance database (Google Sheet):** [Sundance Film Festival 2027 · Festival database](https://docs.google.com/spreadsheets/d/1qekystTtClgFB4MgvJJG1ttxS2mPfq0R3PkhHnPERzo/edit), nine tabs in the festival's own layout (the same data as `public/samples/`, with made-up people). Paste its link in onboarding to set the festival up from it; the dashboard reads it live. The same workbook as a file: `sundance-2027/sundance-2027-festival-database.xlsx`.

The rest of this folder is the small made-up Harbor Lights Film Festival used by the unit tests and the evaluation: its people, films and email addresses are all invented.

- **Harbor Lights working copy (tests only):** [Google Sheet](https://docs.google.com/spreadsheets/d/18Pp1GAMQz__QzyvKYlddcR-agiG1p7rH5QJq8NV9lNM/edit). Edit this one; the dashboard's Data tab reads it.
- `harbor-lights-festival-data.xlsx`: the same workbook as a file, including the Read me tab and dropdowns. Upload it to Google Drive to make your own copy. Note that the app finds tabs by fixed tab IDs, so a fresh upload needs its tab IDs reset (see `src/data/sheet.ts`).
- `csv/`: one CSV per tab, a plain-text snapshot of the built-in mock festival. Regenerate with `npx tsx scripts/export-csv.ts`.

These snapshots match the built-in data in `src/data/seed.ts`. Edits you make in the live sheet are not copied back here automatically.
