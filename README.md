# delphi-inft-platform

Static Firebase Hosting + Cloud Firestore platform for CAPS Grade 10–11 IT with a Delphi 2010 IDE simulator.

## Setup (first deployment)
1. Create a Firebase project. Enable **Authentication → Sign-in method → Email/Password** and create the **Firestore** database.
2. Paste your web-app config into `public/js/firebase-config.js` (until you do, `setup.html` shows a help panel instead of the wizard).
3. In Authentication → Settings → **Authorized domains** make sure the address you will use (e.g. `your-project.web.app`) is listed — the verification e-mail link needs it.
4. Deploy: `firebase deploy --only firestore:rules,firestore:indexes,hosting`
5. **Before sharing the address**, create a one-time setup code so nobody else can register as administrator first:
   `npm i firebase-admin && export GOOGLE_APPLICATION_CREDENTIALS=… && node scripts/create-setup-code.mjs`
6. Open **`/setup.html`** and follow the wizard: administrator name, **real e-mail + strong password (12+ characters)** → Firebase e-mails a **verification link** → open it → district name/id + the setup code → *Finish*. The page then switches itself off for good (`config/setup` is immutable). Later sign in at `index.html` with the **e-mail address** (a "Forgot your password?" link appears once an e-mail is typed).
7. Enable automatic deletion (TTL) on the expiry field of the four expiring collections (deletion can lag by about a day; rules and screens already hide expired data):
   `for g in taskReviews submissions marks diagStats passwordResetRequests; do gcloud firestore fields ttls update expireAt --collection-group=$g --enable-ttl; done`
8. Admin dashboard → add a school → create teachers. Teachers create classes and paste a learner list. Upload hidden tests: `node scripts/seed-secret-tests.mjs`.

## Classes, learners and forgotten passwords (free plan — no server code)
**Teacher dashboard**
- *Classes:* **Rename**, **Archive/Restore** (hidden from the list, records kept; "Show archived classes"). Permanent deletion is for administrators only.
- *Learners:* **Edit** (name, move to another of your classes — progress starts afresh in the new class), **Deactivate/Reactivate** (the account is locked out by the security rules; nothing is deleted), **Request password reset**. Deactivated learners are hidden unless "Show deactivated learners" is ticked.
- Permanent deletion of a learner's sign-in account is not possible from a browser; use Firebase console → Authentication (their records expire by themselves).

**Forgotten learner password — the manual process**
1. The learner opens **`reset-request.html`** (link on the sign-in page) and types their username and full name. The page always shows the same thank-you message, so it cannot be used to find out who has an account. (One open request per username; honeypot + 1-minute cooldown against spam.)
2. The teacher sees it under **Password-reset requests**, checks it really is the learner (names that do not match the roster are flagged) and presses **Approve** (or Decline). Teachers can also file a request themselves from the roster.
3. An administrator runs, on their own computer: `node scripts/process-reset-requests.mjs --list` then `--apply` (add `--dry-run` first if you like). It sets a random temporary password for every **approved** request, signs the person out everywhere, forces a password change at next sign-in, removes the request, writes an audit entry and saves a **sheet** (class, learner, username, temporary password, teacher). Hand the sheet to the teacher and delete the file. Requests for deactivated, missing or re-assigned accounts are skipped and reported.
4. Staff (teacher) requests wait on the **administrator dashboard** for the administrator's approval.
Unhandled requests disappear after 30 days.

## Where learner data lives (design v2.1)
| What | Where | How long |
| :-- | :-- | :-- |
| Work in progress (code, form) | the learner's **browser only** (`local-store.js`, per learner) | 7 days; wiped on sign-out on a shared computer |
| Progress metadata (scores, attempts, hash) — **no code** | `submissions` | 183 days by default (admin can set 30–365) |
| Completion package: final code + DFM + diff + effort metrics | `taskReviews` | **7 days** (a teacher may pin one for up to 183 days) |
| Hidden-test results recorded by the teacher | `marks` (no code) | 183 days by default |

## Local checks (no Firebase needed)
`node tests/engine.test.mjs` · `node tests/codegen.test.mjs` · `node tests/tasks.test.mjs` · `node tests/state.test.mjs` · `node tests/compiler.test.mjs` · `node tests/diff.test.mjs` · `node tests/password-policy.test.mjs` · `tests/local/run.sh` (IndexedDB store) · `tests/setup/run.sh` (setup wizard) · `tests/teacher/run.sh` (class/learner management + reset-request page) · `node tests/reset-script.test.mjs` · `tests/ui/run.sh` (jsdom browser simulation of the whole IDE page, incl. Activities 1 and 2). **Rules tests** (`tests/rules`, needs the Firebase emulator: `cd tests/rules && npm i && npm test`) were written but could not be run where this was built — run them before going live.

## The IDE (matches the supplied Delphi 2010 simulator)
`ide.html` reproduces the simulator layout: title/menu/toolbar, task bar (pills, Hint, Check Task, Solved n/N), Visual → Code mirror,
Structure + Object Inspector (left), Design / Code / DFM centre with Messages and a live running form, Tool Palette (right).
Modules in `public/js/ide/`: `ide-state` (model, undo, DFM) · `unit-codegen` (class declarations, handler stubs, rename refactor) ·
`ide-palette` (palette + structure) · `ide-designer` (8px grid, drag/resize, handles, keyboard nudge) · `ide-inspector` · `ide-editor`
(syntax colours, line numbers) · `ide-preview` (F9 live form) · `vcl-skins` / `vcl-colors` · `pascal-engine` · `test-runner`.
Tasks: the simulator's E1–E5 and M1–M5 are in `data/tasks/g10-easy.json` and `g10-medium.json`, each with hidden tests in `scripts/hidden-tests/`.

## Compiler (phase P0-c, built)
`ide-compiler.js` + `dcc-messages.js` + `vcl-catalog.js` give Delphi-2010-style messages (`[DCC Error] Unit1.pas(23): E2003 Undeclared identifier: 'Edit1'`): undeclared names, units missing from `uses` (Math, Graphics…), static types (E2010/E2015/E2250), argument counts, var parameters, FOR-variable assignment, handler prototypes without bodies (E2065), the DFM event link check, and hints/warnings (H2164, H2077, W1035, W1036). **Run is refused while there are errors**; warnings and hints never block. Task tests compile first (`@compiler` / `@exceptions` assertions), the code generator manages the `uses` clause like Delphi, and the Messages window rows are clickable with a "What does this mean?" explanation. Wording marked VERIFY must be confirmed on a lab PC with `scripts/verify-dcc-messages.md`.

## Activities (converted from the supplied single-page simulators)
`activity-1-pane-navigation` (pane scavenger hunt, rename/refactor, Pascal mirror) and `activity-2-vcl-selection-layout` (VCL selection, nested TPanel, grid, TabOrder, TBitBtn.Kind, TImage.Stretch). Interaction tasks use `@session` assertions, wrong-click scaffolding (`guide`), `hintQuiz`, `autoCheck`, guided auto-advance. Reference solutions live in `scripts/reference-solutions/` (not served to learners). Activity 3 is specified in the design document (needs the compiler first).

## Task-pack schema additions (all optional, backwards compatible)
`code` (pill label) · `hints[]` (progressive hints) · `successMsg` · test `feedback` (learner-friendly failure text) ·
tests without `trigger` are design-time structure checks (`Type`, `Name`, `Caption`…) · comp `@messages` reads ShowMessage output ·
assertion ops `notEquals`, `equalsIgnoreCase` · `@session` / `@unit` pseudo-components · `guide`, `autoCheck`, `completionQuiz`, `hintQuiz`, pack flags `guided` / `cumulative` / `namingMode` · component `parent` (nesting).

## Not built yet (from the spec tree)
student.html, quiz.html + quiz-engine, offline draft queue, diff viewer. Learners land in the IDE (`STUDENT_HOME` in auth-service.js).

## Known limits
- Rules are the spec's, plus an append-only `auditLogs` rule. The attempt cap (`MAX_SUBMISSIONS`) and `disabled` flag are enforced
  in client code only; learners could also write their own score fields. For tamper-proof grading use a Cloud Function.
- Hidden-test results are displayed/exported by the teacher page but not persisted (teachers cannot write `submissions` under the spec rules).
- Task `hint` text contains the full answer and ships in the public JSON.
- Firebase SDK loads from gstatic at the pinned 10.14.1; vendor it locally for offline schools.
