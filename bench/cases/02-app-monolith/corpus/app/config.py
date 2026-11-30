"""Settings, read once from the environment (12-factor)."""
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://fernbrook@localhost:5432/fernbrook"
    redis_url: str = "redis://localhost:6379/0"

    payflow_base_url: str = "https://api.payflow.example/v2"
    payflow_api_key: str = ""

    mailpost_base_url: str = "https://api.mailpost.example"
    mailpost_api_key: str = ""
    sender_address: str = "bookings@fernbrook.example"

    deposit_cents: int = 1500
    max_booking_hours: int = 4


settings = Settings()
