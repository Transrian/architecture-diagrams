"""Data access. The only module that opens database sessions and writes SQL."""
from contextlib import contextmanager

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models import Booking, Room

engine = create_engine(settings.database_url, pool_size=5)
SessionLocal = sessionmaker(bind=engine)


def get_session():
    """FastAPI dependency: one session per request."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@contextmanager
def session_scope():
    """Used outside requests (background jobs)."""
    session = SessionLocal()
    try:
        yield session
        session.commit()
    finally:
        session.close()


class RoomRepository:
    def __init__(self, session):
        self.s = session

    def list_active(self):
        return self.s.scalars(select(Room).where(Room.active.is_(True))).all()

    def is_free(self, room_id, start, hours):
        ...  # overlap query on bookings

    def free_slots(self, room_id, day):
        ...


class BookingRepository:
    def __init__(self, session):
        self.s = session

    def add(self, data, charge_id):
        booking = Booking(room_id=data.room_id, member_email=data.member_email,
                          start=data.start, hours=data.hours, charge_id=charge_id)
        self.s.add(booking)
        self.s.commit()
        return booking

    def get(self, booking_id):
        return self.s.get(Booking, booking_id)

    def mark_cancelled(self, booking_id):
        self.get(booking_id).status = "cancelled"
        self.s.commit()
