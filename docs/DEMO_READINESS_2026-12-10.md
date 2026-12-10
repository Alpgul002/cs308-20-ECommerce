# Demo readiness — 10 December 2026

Target: **11 December progress demo**, five minutes, one presenter, application only. Based on the professor's supplied 24-step announcement and `Course Project.pdf`. The exact meeting time has not been supplied.

## Source and implementation

Starting point: `feature/ozan-sprint3-demo` at `dbcff033d0dc975ace1b0aaa9f7fa97fd2413149`. Work is isolated in `feature/ozan-demo-final-check`; no teammate branch was overwritten and `main` was not merged automatically.

New work:

- Fresh rehearsal data: Mirrorless Camera 0, Mechanical Keyboard 1, Pocket Speaker 34. Existing databases and normal catalog seeds remain untouched.
- Clear **Last 1 unit** stock labels in the list and detail view.
- Explicit local/external SMTP modes, ignored `.env.demo`, startup validation and Windows launcher. Local capture is labeled honestly; external settings are used when selected.
- One complete UI scenario covers guest browsing, registration, explicit login, persistent cart, checkout, on-screen invoice, equal SMTP/PDF attachment, stock reduction, delivery management, immediate rating and pending/approved/rejected comments.
- A launcher integration check proves the configured SMTP transport receives the PDF. Both checks are included in CI and `npm run check`.
- Schema v10 contract summary, current handoff correction, five-minute runbook and evidence index.

Existing checkout, delivery, rating, moderation and formal invoice components remain their original authors' work. These changes make the combined product reproducible and verifiable; they do not transfer ownership of earlier contributions to Ozan.

## Local verification

Windows, Node 24, npm 10.9.4, Chromium. Test results are local execution evidence; GitHub CI must be checked for the published revision separately.

| Check | Result |
| --- | --- |
| Fresh clone + `npm ci` | Passed |
| Backend tests (unit and integration mixed) | **382 passed**, including 4 new rehearsal tests |
| Frontend tests (unit and component mixed) | **148 passed** |
| React production build | Passed |
| Existing browser regression suite | **32 passed**, no failed/skipped cases |
| Professor's complete UI demo | **1 passed**, separate clean database; 24 requirement steps, not 24 tests |
| Real launcher + configured SMTP receiver | Passed; receiver was private/local |
| Visible local store | Opened; fresh guest bag and B stock 1 confirmed |
| External email provider / real recipient inbox | **Not configured or verified** at user's request |
| Human five-minute rehearsal | **Still required**; automation speed is not presentation timing |
| Second physical machine | **Not verified** |

The final stock-label text change is covered by the full professor demo test and rebuilt bundle. The existing 32-case suite ran before that wording-only change; its covered behaviors were unchanged. CI reruns all suites for the published revision.

Evidence supplied with the local delivery: `unit-integration-tests.txt`, `build.txt`, `browser-regression-tests.txt`, `professor-demo-test.txt`, `rehearsal-launcher-test.txt`, both Playwright reports, screenshots, a generated invoice PDF and its local SMTP message. These are rehearsal artifacts, not a real external inbox receipt.

The dependency audit reported three findings in the development test-tool chain (`vitest`, `@vitest/mocker`, `tinypool`). They are not reported as fixed. No forced major-version upgrade was applied immediately before the demo. The store remains bound to loopback; this is a local course prototype, not a deployment approval.

## Quantitative rubric — do not confuse totals with proof

The PDF requires at least **5 meaningful commits per member**, **25 new unit cases**, **5 new bug reports**, and **30 sprint backlog items** per demo. Timing and quality matter; unnecessary commits, manufactured bugs and last-night quantity padding are explicitly unacceptable.

### Commits

At the starting common demo revision, excluding merge commits, Git author counts were:

| Recorded author | Commits reachable from common demo HEAD | Interpretation |
| --- | ---: | --- |
| Alp Eren Gül | 20 | Numerical threshold present; assess meaning/time window |
| Tuna | 13 | Numerical threshold present; assess meaning/time window |
| Ozan (`ozanbaristurgutt`) | 8 | Already above 5 before this final preparation |
| Deniz Çolak / DenizColak, same recorded email | 7 | Numerical threshold present; assess meaning/time window |
| EgemenYis | 1 | **Individual contribution evidence needs checking** |
| Codex | 6 | Do not automatically allocate to any student |
| Atakan | 0 on this HEAD; 13 on other fetched branches | Other branches have contributions; their acceptance/integration and time window need checking |

These are Git author counts, not an academic grade. Team membership and aliases must be confirmed from actual records. Ozan completing the remaining technical work cannot create another member's past contribution or Scrum attendance. Do not rewrite authors or backdate commits. Optional Atakan branches should not be merged blindly: their migration numbering conflicts with the common invoice schema, and they are not needed to perform the professor's given flow.

### New unit cases

A conservative existing selection beyond the old SCRUM-12 baseline `09b0387` is **32** cases: `backend/test/bank.test.js` (12), pure transition cases in `backend/test/deliveryStatus.test.js` (10, excluding the database/schema case), `frontend/src/checkoutAttempt.test.js` (4), `frontend/src/scrum20.api.test.js` (6 mocked-transport cases). Even excluding the last group gives 26. Preserve the real first-introduced commits and applicable demo time window. The 382/148 totals include integration/component tests and must not all be described as “new unit tests.”

### Bug reports

Existing distinct Sprint 3 records to link and review:

| Record | Evidence / caution |
| --- | --- |
| Catalog retry restores stale account/cart | `SCRUM-19_BUG_REPORT.md`; matching browser regression |
| Client discards structured API error details | `SCRUM-20_BUG_REPORT.md`; six regression cases describe one bug |
| Guest cart silently drops unavailable item at sign-in | Actual Jira **SCRUM-30**; teammate's regression is on PR #9's base branch |
| Review Like controls / restrictions | Actual Jira **SCRUM-43**, PR #15; frontend controls removed. Do not claim an unverified backend restriction fix |
| Clean installation after branch integration fails from stale lockfile | `SCRUM-19_INSTALL_BUG_REPORT.md`; already reported in the 4 December handoff, reproduction repeated 10 December. Historical intermediate state, not a new defect invented today |

Older `BUG_REPORTS.md` and `SCRUM-12_BUG_REPORTS.md` contain additional records. Only count distinct genuine defects within the applicable demo period; S12-06/S12-07 are explicitly preventive regression work, not proven old defects. Jira descriptions, dates and acceptance still need checking. A retrospective report does not alter its discovery or fix dates.

### Sprint backlog

The supplied screenshots show **19 Sprint 3 + 6 Sprint 4 tickets = 25 visible records**. They do not show all older sprint records. The prepared 36-item planning document is not proof that 36 Jira issues exist. SCRUM-29 and SCRUM-31 share the same email title; inspect their descriptions before treating them as distinct work. The minimum 30 is therefore **not yet independently verified**. Export/list all applicable sprint issues, remove genuine duplicates, and link completed work to commits/tests. Do not create filler issues just to reach 30.

## Ozan's Jira closure evidence

| Issue | Technical evidence now available | Remaining acceptance check |
| --- | --- | --- |
| SCRUM-19 | Shared source, clean install, regression suite, fixture isolation | Review exact common release and preserve history |
| SCRUM-20 | Current contract, structured errors, schema v10, API tests | Actual team acceptance of the contract |
| SCRUM-21 | Real signup/login/bag/checkout/invoice plus failure/recovery cases | Link passed checks to final reviewed revision |
| SCRUM-24 | Search/sort/details and stock B 1→0, C 34→33 | Link regression and full-flow evidence |
| SCRUM-25 | Entire professor flow through customer and manager screens | Real external inbox receipt and timed live rehearsal |
| SCRUM-26 | Repeatable startup, Windows launcher, runbook, reports and source package | Team review, final release branch/tag policy, second-machine check and Jira evidence |

Jira statuses were not silently changed to Done. Passing code tests does not constitute team approval, attendance evidence or confirmation of real email delivery. The final go/no-go checks are: real inbox PDF, complete Jira/count evidence, individual contribution mapping, and two successful human rehearsals under five minutes.
