"""Thin client for the PayFlow payments API (deposits and refunds)."""
import httpx

from app.config import settings


class PaymentDeclined(Exception):
    pass


class PayFlowClient:
    def __init__(self):
        self.http = httpx.Client(
            base_url=settings.payflow_base_url,
            headers={"Authorization": f"Bearer {settings.payflow_api_key}"},
            timeout=10,
        )

    def charge_deposit(self, email: str, cents: int) -> str:
        r = self.http.post("/charges", json={"amount": cents, "currency": "EUR", "customer_email": email})
        if r.status_code == 402:
            raise PaymentDeclined()
        r.raise_for_status()
        return r.json()["id"]

    def refund(self, charge_id: str) -> None:
        self.http.post(f"/charges/{charge_id}/refund").raise_for_status()
