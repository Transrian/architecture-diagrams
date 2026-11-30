"""Background jobs, executed by the RQ worker process (queue "emails").

Enqueued by BookingService.create_booking; never imported by the routes.
"""
import httpx

from app.config import settings
from app.repositories import BookingRepository, session_scope


def send_confirmation(booking_id: int) -> None:
    with session_scope() as session:
        booking = BookingRepository(session).get(booking_id)
        if booking is None or booking.status != "confirmed":
            return
        r = httpx.post(
            f"{settings.mailpost_base_url}/messages",
            headers={"X-Api-Key": settings.mailpost_api_key},
            json={
                "from": settings.sender_address,
                "to": booking.member_email,
                "template": "booking-confirmed",
                "vars": {"room": booking.room_id, "start": booking.start},
            },
            timeout=15,
        )
        r.raise_for_status()  # RQ retries failed jobs
