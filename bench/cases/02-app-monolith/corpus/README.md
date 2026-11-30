# Fernbrook Rooms

Room booking app for the members of the Fernbrook community centre (fictional).
Members pick a room and a time slot in the browser, pay a small deposit, and receive a
confirmation e-mail a few seconds later.

## Layout

- `frontend/` — single-page app (TypeScript, React, Vite).
  - `src/pages/BookingPage.tsx`: room picker and booking form (not shown here, UI only);
    it never calls `fetch` itself, it goes through `src/api.ts`.
  - `src/api.ts`: the only module that talks to the backend.
  - `npm run build` writes `frontend/dist/`, which the web process serves at `/`.
- `app/main.py` — the FastAPI application: mounts the routers and the built SPA.
- `app/routes/` — HTTP routes (`rooms.py`, `bookings.py`). Keep them thin: validation and
  status codes only, no SQL and no business rules.
- `app/services/` — business logic (`booking_service.py`) and the PayFlow client (`payments.py`).
- `app/repositories.py` — every SQL query goes through here (SQLAlchemy sessions).
- `app/models.py` — SQLAlchemy models (`Room`, `Booking`).
- `app/jobs/emails.py` — background jobs executed by the worker (confirmation e-mails).
- `app/config.py` — settings read from environment variables.

## Running

Two long-running processes, declared in the `Procfile`:

- `web`: uvicorn serving the API and the SPA on port 8000;
- `worker`: an RQ worker listening on the `emails` queue.

Both need PostgreSQL (`DATABASE_URL`) and Redis (`REDIS_URL`). Redis is only used as the RQ
job queue; there is no cache yet (see issue #41, not started).

The `release` line runs the database migrations once per deploy; it is not a long-running process.

## External services

- **PayFlow** (`api.payflow.example`) takes the deposit. It is called synchronously while the
  booking request is being handled, so a declined card returns HTTP 402 to the browser.
- **Mailpost** (`api.mailpost.example`) sends the e-mails. Only the worker calls it, never the
  web process, so a slow Mailpost never slows down a booking.

## Local development

```sh
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=dev postgres:16
docker run -d -p 6379:6379 redis:7
honcho start            # runs web + worker from the Procfile
cd frontend && npm run dev
```
