"""GET /api/rooms: read-only room catalogue and free slots."""
from fastapi import APIRouter, Depends

from app.repositories import RoomRepository, get_session

router = APIRouter()


@router.get("")
def list_rooms(session=Depends(get_session)):
    return [room.to_dict() for room in RoomRepository(session).list_active()]


@router.get("/{room_id}/slots")
def free_slots(room_id: int, day: str, session=Depends(get_session)):
    # No business rule here: the repository computes the free slots in SQL.
    return RoomRepository(session).free_slots(room_id, day)
