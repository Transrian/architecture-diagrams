// The only module of the SPA that talks to the backend (same origin, /api/*).
// BookingPage.tsx imports listRooms, freeSlots and createBooking from here.

export interface Room { id: number; name: string; capacity: number }

export async function listRooms(): Promise<Room[]> {
  const r = await fetch('/api/rooms')
  return r.json()
}

export async function freeSlots(roomId: number, day: string): Promise<string[]> {
  const r = await fetch(`/api/rooms/${roomId}/slots?day=${encodeURIComponent(day)}`)
  return r.json()
}

export async function createBooking(body: { room_id: number; member_email: string; start: string; hours: number }) {
  const r = await fetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (r.status === 409) throw new Error('This slot was just taken.')
  if (r.status === 402) throw new Error('Your card was declined.')
  return r.json()
}
