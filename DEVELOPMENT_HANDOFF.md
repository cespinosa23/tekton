# Development Handoff

Last updated: 2026-12-02

This file is a portable project handoff for Copilot, Claude Code, or another
developer. It records the current operational state and important decisions;
it is not a transcript of every chat or command.

## Project

- Tekton is a React/Vite frontend with a FastAPI/SQLAlchemy backend and MySQL.
- Production is `https://app.tekton.energy`.
- The codebase was synced to `main` at `2ba3fbd` (`origin/main`) before this
  handoff file and README link were added. This handoff is a documentation-only
  follow-up to that codebase state.
- CI is verification-only: migration check, backend tests, frontend lint, and
  frontend build. It does not deploy to production.

## Deployment and testing status

- CI passed for the latest pushed commit, `2ba3fbd`.
- Local validation previously passed: 70 backend tests, frontend lint with
  zero errors (25 warnings remain), and the frontend production build.
- The user pulled and redeployed staging from `/home/ubuntu/tekton-staging`.
  Staging uses database `tekton_staging`, backend service
  `tekton-backend-staging`, backend port `8001`, and public URL
  `http://209.74.82.224:8080`.
- Staging smoke-tested successfully after sign-in: dashboard and all 12
  navigation sections loaded; quotation, attendance, and payment forms opened
  and canceled; no browser/network errors were observed after authentication.
- A uniquely labeled staging quotation draft was created, saved, previewed,
  archived, and permanently deleted. The API confirmed it was absent afterward.
  It was not finalized or sent. No other staging records were changed.
- Production has not been pulled, migrated, or otherwise changed during this
  work.

## Important operational guidance

- Before any production rollout, inspect the production checkout and database
  revision, take a verified database backup, and prepare a rollback plan.
  Do not assume the production database is fresh.
- The migration graph has two initial-schema roots. For a new empty database,
  use the tested sequence documented in `DEPLOY.md` and `STAGING.md`:

  ```bash
  alembic upgrade 39da0c033061
  alembic stamp f5d7fa826dc4
  alembic upgrade head
  ```

  For an existing database already at the merge point or later, verify its
  revision and use `alembic upgrade head`.
- `backend/seed.py` contains demo accounts and a destructive `--reset` option.
  Use it only on a disposable local database, never on staging or production.
- Staging currently uses plain HTTP. Restrict port 8080 to trusted IPs or add
  HTTPS before using it for sensitive credentials. If a production password
  was entered over HTTP, rotate it.
- The staging quotation preview exposed unprofessional saved company/payment
  and note text. The test quotation used neutral payment text, but the saved
  company settings were not changed. Review those settings before using
  quotations outside testing.
- Staging `/api/docs` does not render the Swagger UI, while
  `/api/openapi.json` returns a valid schema. This has not blocked app testing
  and is low priority unless interactive API docs are needed.
- A bootstrap credential previously appeared in a historical version of
  `DEPLOY.md`. It has been removed from the current file, but Git history
  retains old revisions. Rotate it anywhere it may have been used.

## Recommended next steps

1. Secure staging access (HTTPS or an IP-restricted firewall rule).
2. Review and correct staging quotation defaults before further quotation
   testing.
3. Before production deployment, verify the live database revision and take a
   restorable backup; rehearse the rollout and rollback plan.
4. Keep production deployment a separate, explicit user-approved step.

## Documentation map

- `README.md`: local development and checks.
- `DEPLOY.md`: production deployment and migration guidance.
- `STAGING.md`: staging setup and redeployment.
- `.github/workflows/ci.yml`: CI verification workflow.
