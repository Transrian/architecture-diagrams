"""Entry point of the web process: `uvicorn app.main:app` (see Procfile)."""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.routes import bookings, rooms

app = FastAPI(title="Fernbrook Rooms")

app.include_router(rooms.router, prefix="/api/rooms", tags=["rooms"])
app.include_router(bookings.router, prefix="/api/bookings", tags=["bookings"])


@app.get("/healthz")
def health():
    return {"ok": True}


# The built SPA (frontend/dist) is served by the same process, after the API routes.
app.mount("/", StaticFiles(directory="frontend/dist", html=True), name="spa")
