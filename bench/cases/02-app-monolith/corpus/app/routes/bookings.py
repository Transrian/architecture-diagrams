"""POST /api/bookings and DELETE /api/bookings/{id}."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr

from app.repositories import get_session
from app.services.booking_service import BookingService, SlotTaken
from app.services.payments import PaymentDeclined

router = APIRouter()


class BookingIn(BaseModel):
    room_id: int
    member_email: EmailStr
    start: str          # ISO datetime, local time
    hours: int


@router.post("", status_code=201)
def create_booking(body: BookingIn, session=Depends(get_session)):
    try:
        booking = BookingService(session).create_booking(body)
    except SlotTaken:
        raise HTTPException(409, "slot already booked")
    except PaymentDeclined:
        raise HTTPException(402, "deposit declined")
    return booking.to_dict()


@router.delete("/{booking_id}")
def cancel_booking(booking_id: int, session=Depends(get_session)):
    BookingService(session).cancel(booking_id)
    return {"cancelled": booking_id}
