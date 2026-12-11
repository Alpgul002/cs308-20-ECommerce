# SCRUM-19: merged frontend dependency missing from the shared lockfile

Severity: high for clean installation. Status: fixed during the 4 December integration in `c6fc6a8`; report expanded and reproduction repeated on **10 December 2026**. This is not a newly discovered production failure, and the report date is not backdated.

## Context and trigger

The checkout/registration branch introduced `jsdom@^26.1.0` in `frontend/package.json`. Combining those manifests with the backend branch's unchanged root lockfile blocked a fresh `npm ci`. The 4 December [handoff](SPRINT3_OZAN_HANDOFF.md) already recorded this integration defect under “Temiz kurulum.” It occurred in an uncommitted integration state, not in the final published merge.

## Reproduction

In a separate empty directory, reconstruct that incompatible combination from committed inputs:

- `package.json`, `backend/package.json`, `frontend/package.json` from integration commit `c6fc6a8e42a76ff023d77bfd282082413ff1085b`.
- `package-lock.json` from its backend parent `bd13eaf1902f2a29a4511eca68af7f38a7b34474`.
- Run `npm ci --dry-run --ignore-scripts --no-audit --no-fund` (npm 10.9.4, Node 24).

Expected: a reproducible dependency installation for the combined workspaces.

Observed on 10 December: exit **1**, `EUSAGE`, including:

```text
npm error Missing: jsdom@26.1.0 from lock file
```

The additional missing transitive dependencies are consequences of the same defect and must not be counted as separate bugs. The reproduction deliberately reconstructs the historical intermediate state outside the working demo; it does not introduce a defect into the project.

## Fix and verification

Commit `c6fc6a8` synchronized the shared lockfile with the combined workspaces. The current demo candidate was cloned into a new directory and `npm ci` succeeded; backend/frontend tests, production build and browser tests passed. Full local reproduction output is supplied in the delivery evidence as `historical-lockfile-reproduction.txt`.

This report documents the existing fix; it does not claim a new code fix on 10 December. A Jira issue key has not been invented. Link this report to the existing SCRUM-19 integration record, or create a retrospective bug record with its actual dates if the team requires one.
