# Multilingual Notes

A full-stack multilingual note-taking application supporting **23 languages** (English + all 22 Scheduled Indian Languages), built with a **Vite multi-page frontend**, a **Go + pure-Go SQLite backend**, and **Docker Compose** with Nginx reverse-proxying.

---

## Project Structure

```text
multilingual-notes/
├── docker-compose.yml      # Orchestrates backend, frontend, healthchecks, and SQLite volume
├── README.md               # Project documentation and setup guide
├── backend/                # Go HTTP API + pure-Go SQLite persistence
│   └── Dockerfile          # Multi-stage golang:1.22-alpine -> alpine:3.20 static build
└── frontend/               # Vite Multi-Page Application (MPA)
    ├── Dockerfile          # Multi-stage node:20-alpine -> nginx:1.27-alpine build
    └── nginx.conf          # Serves MPA HTML routes & proxies /api/ to backend:8080
```

### Frontend Pages (Vite MPA)

- `/` & `/index.html` — Notes dashboard, search, and language filtering
- `/editor.html` — Multilingual note editor
- `/share.html` — Shared note viewer
- `/settings.html` — Language, script, and application preferences
- `/assets/` — Fingerprinted CSS/JS production bundles

---

## Supported Languages (23)

| # | Language | Native Name | Code | Direction |
|---|----------|-------------|------|-----------|
| 1 | English | English | `en` / `en-IN` | LTR |
| 2 | Assamese | অসমীয়া | `as` / `as-IN` | LTR |
| 3 | Bengali (Bangla) | বাংলা | `bn` / `bn-IN` | LTR |
| 4 | Bodo | बड़ो | `brx` / `brx-IN` | LTR |
| 5 | Dogri | डोगरी | `doi` / `doi-IN` | LTR |
| 6 | Gujarati | ગુજરાતી | `gu` / `gu-IN` | LTR |
| 7 | Hindi | हिन्दी | `hi` / `hi-IN` | LTR |
| 8 | Kannada | ಕನ್ನಡ | `kn` / `kn-IN` | LTR |
| 9 | Kashmiri | कॉशुर / کٲشُر | `ks` / `ks-IN` | RTL / Bi-script |
| 10 | Konkani | कोंकणी | `kok` / `kok-IN` | LTR |
| 11 | Maithili | मैथिली | `mai` / `mai-IN` | LTR |
| 12 | Malayalam | മലയാളം | `ml` / `ml-IN` | LTR |
| 13 | Manipuri (Meitei) | ꯃꯩꯇꯩꯂꯣꯟ | `mni` / `mni-IN` | LTR |
| 14 | Marathi | मराठी | `mr` / `mr-IN` | LTR |
| 15 | Nepali | नेपाली | `ne` / `ne-IN` | LTR |
| 16 | Odia (Oriya) | ଓଡ଼ିଆ | `or` / `or-IN` | LTR |
| 17 | Punjabi | ਪੰਜਾਬੀ | `pa` / `pa-IN` | LTR |
| 18 | Sanskrit | संस्कृतम् | `sa` / `sa-IN` | LTR |
| 19 | Santali | ᱥᱟᱱᱛᱟᱲᱤ | `sat` / `sat-IN` | LTR |
| 20 | Sindhi | سنڌي / सिन्धी | `sd` / `sd-IN` | RTL / Bi-script |
| 21 | Tamil | தமிழ் | `ta` / `ta-IN` | LTR |
| 22 | Telugu | తెలుగు | `te` / `te-IN` | LTR |
| 23 | Urdu | اردو | `ur` / `ur-IN` | RTL |

---

## Running with Docker Compose

Ensure Docker and Docker Compose (`docker compose`) are installed, then run from inside `multilingual-notes/`:

```bash
docker compose up --build
```

Once healthy:

- **Frontend (Nginx):** http://localhost:3000
- **Backend API (Go):** http://localhost:8080
- **Healthcheck:** http://localhost:8080/api/health (and via proxy at http://localhost:3000/api/health)

### Container Architecture

- **`notes-backend`** (`./backend`): Static Go binary (`CGO_ENABLED=0`) on `alpine:3.20`, listening on port `8080`, storing SQLite data at `/data/notes.db` on the named volume `notes_sqlite_data`.
- **`notes-frontend`** (`./frontend`): Built with `node:20-alpine` (`npm install` + `npm run build`) and served by `nginx:1.27-alpine` on port `80` (mapped to `3000:80`). Waits for `notes-backend` to pass its `/api/health` check before starting, and proxies `/api/` requests to `http://backend:8080`.

To stop containers while preserving the SQLite volume:

```bash
docker compose down
```

To remove containers **and** delete persisted SQLite data:

```bash
docker compose down -v
```

---

## Local Development Setup

### Prerequisites

- Go `1.22+`
- Node.js `20+` and `npm`

### 1. Start the Backend

```bash
cd backend
go mod download
PORT=8080 DB_PATH=./notes.db go run .
```

The Go API server will start on `http://localhost:8080`.

### 2. Start the Frontend (Vite Dev Server)

In a separate terminal:

```bash
cd frontend
npm install
npm run dev
```

For production bundling preview:

```bash
cd frontend
npm run build
npm run preview
```
