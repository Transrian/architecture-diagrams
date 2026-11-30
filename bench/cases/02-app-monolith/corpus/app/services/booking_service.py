"""Business rules of a booking. Runs inside the web process."""
from redis import Redis
from rq import Queue

from app.config import settings
from app.repositories import BookingRepository, RoomRepository
from app.services.payments import PayFlowClient

# RQ queue named "emails", stored in Redis. The worker process consumes it.
emails_queue = Queue("emails", connection=Redis.from_url(settings.redis_url))


class SlotTaken(Exception):
    pass


class BookingService:
    def __init__(self, session):
        self.rooms = RoomRepository(session)
        self.bookings = BookingRepository(session)
        self.payments = PayFlowClient()

    def create_booking(self, data):
        if data.hours > settings.max_booking_hours:
            raise ValueError("too long")
        if not self.rooms.is_free(data.room_id, data.start, data.hours):
            raise SlotTaken()
        # 1. take the deposit (synchronous HTTP call to PayFlow)
        charge_id = self.payments.charge_deposit(data.member_email, settings.deposit_cents)
        # 2. store the booking
        booking = self.bookings.add(data, charge_id=charge_id)
        # 3. the confirmation e-mail is sent later by the worker; the request returns now
        emails_queue.enqueue("app.jobs.emails.send_confirmation", booking.id)
        return booking

    def cancel(self, booking_id):
        booking = self.bookings.get(booking_id)
        self.payments.refund(booking.charge_id)
        self.bookings.mark_cancelled(booking_id)
