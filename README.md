# Tekton

Tekton is a project operations application with a React frontend and a FastAPI
backend. It uses MySQL for persistent data.

## Local development

Prerequisites: Python 3.11 or 3.12, MySQL 8, and Node.js 20.

### Backend

Create a local MySQL database, then copy `backend/.env.example` to
`backend/.env` and set the database values, a local-only `SECRET_KEY`, and mail
settings. Do not copy production credentials into a local environment.

In PowerShell, from the repository root:

```powershell
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
alembic upgrade head
uvicorn app.main:app --reload
```

The API is available at `http://localhost:8000`; its OpenAPI docs are at
`http://localhost:8000/docs`.

### Frontend

In a second terminal, from the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Vite serves the frontend at `http://localhost:5173`. The API client defaults to
`http://localhost:8000`; set `VITE_API_URL` only if your local API uses another
URL.

## Checks

Run backend tests from `backend`:

```powershell
python -m pytest -q
```

Build the frontend from `frontend`:

```powershell
npm run build
```

GitHub Actions runs the migration chain, backend tests, frontend lint, and
frontend build for pushes to `main` and pull requests targeting `main`.
`DEPLOY.md` and `STAGING.md` cover server deployment. `backend/seed.py` creates
sample data and demo accounts with fixed credentials. Use it only with a
disposable local database; its `--reset` option is destructive. Never run it
against production.

For a portable status and handoff for AI-assisted development, see
[`DEVELOPMENT_HANDOFF.md`](./DEVELOPMENT_HANDOFF.md).
