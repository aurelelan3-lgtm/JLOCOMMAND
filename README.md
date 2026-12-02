# NETTARA

NETTARA is a mobile-friendly wealth and budget tracker. The static app works as an installable PWA and stores data in the browser by default. When served locally by FastAPI, it can also persist app state in PostgreSQL.

**Live website:** [Open NETTARA on GitHub Pages](https://aurelelan3-lgtm.github.io/JLOCOMMAND/)

## Run the app with PostgreSQL locally

Requirements: Python 3.10+, Docker Compose, and Node.js 22+.

1. Start the local database:

   ```powershell
   docker compose up -d --wait db
   ```

2. Install the Python dependencies and start FastAPI:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   .\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
   ```

3. Open [http://127.0.0.1:8000](http://127.0.0.1:8000). The API documentation is at `/docs`.

The backend binds to loopback only and has no authentication. Keep it local; do not expose port 8000 to a network or deploy it publicly. PostgreSQL uses a local development password by default. Set `POSTGRES_PASSWORD` for Compose and a matching `DATABASE_URL` before starting FastAPI if you change it.

## Run the PWA without the backend

Use `npm start` for the preview server, or serve the static files over HTTPS. Browser data stays on that device. The PWA shell is cached for offline use; server-backed sync is only enabled when using the local FastAPI app at `127.0.0.1:8000`.

On Android, use **Install app** when the browser offers it. On iPhone or iPad, open the site in Safari, tap **How to install**, then choose **Share → Add to Home Screen**. Installation requires HTTPS, which GitHub Pages provides; localhost is also treated as secure for local testing.

## GitHub Pages

The `Deploy NETTARA to GitHub Pages` workflow builds a small allowlisted static site and deploys it after pushes to `main` or a manual workflow run. In repository **Settings → Pages**, select **GitHub Actions** as the build and deployment source. The Pages site is frontend-only: GitHub Pages cannot host FastAPI or PostgreSQL, so it uses browser storage instead of the local backend.

The local API provides `GET /api/health`, `GET /api/state`, and `PUT`/`DELETE /api/state/{key}` endpoints for the app's saved data.

To build the Pages artifact locally, run `npm run build:pages`. To run the existing frontend tests, run `npm test`. Backend tests are in `backend/test_main.py` and run with `python -m pytest`.
