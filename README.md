# Sprint Dashboard

A personal, standalone web app that pulls your Azure DevOps board data and shows:

- Stories you delivered **per sprint**
- **Total story points** per sprint and all-time
- **Bug count** linked to each story

Scoped to the custom **Developer** field (your name), with "delivered" defined as
`UAT`, `Development Done`, or `Closed` / `Done`.

## Stack

- **Backend:** Node + Express + TypeScript — holds your PAT server-side, proxies the Azure DevOps REST API.
- **Frontend:** React + Vite + TypeScript + Recharts.

This is a private tool. The PAT lives only in `backend/.env` (gitignored) and never reaches the browser.

## Setup

1. **Create a Personal Access Token (PAT)**
   - Azure DevOps -> avatar (top right) -> **Personal access tokens** -> **New Token**
   - Scope: **Work Items -> Read**, pick an expiry, **Create**, copy it.

2. **Configure the backend**
   ```bash
   cd backend
   copy ..\.env.example .env      # Windows
   # then edit .env and paste your PAT + your Developer name
   npm install
   ```

3. **Configure the frontend**
   ```bash
   cd ../frontend
   npm install
   ```

4. **Run both with one command** (from the project root)
   ```bash
   npm install        # installs the root 'concurrently' helper (one-time)
   npm run dev        # starts backend (:4000) + frontend (:5173) together
   ```

   Open http://localhost:5173.

   Prefer separate terminals? You still can:
   ```bash
   cd backend  && npm run dev      # http://localhost:4000
   cd frontend && npm run dev      # http://localhost:5173
   ```

> **Note:** changes to `backend/.env` (states, points field, developer name) require a backend
> restart to take effect — the dev server only hot-reloads `.ts` files, not `.env`.

## Diagnostics

If the Developer field isn't auto-detected, open http://localhost:4000/api/fields?q=developer
to see the exact field reference name, then set `DEVELOPER_FIELD` in `backend/.env`.
