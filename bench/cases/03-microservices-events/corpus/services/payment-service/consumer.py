"""payment-service: consumes order.placed, charges the card, publishes payment.completed."""
import json
import os

import httpx
from confluent_kafka import Consumer, Producer

BROKERS = os.environ["KAFKA_BROKERS"]
PAYGRID = os.environ["PAYGRID_URL"]          # https://api.paygrid.example/v1

consumer = Consumer({"bootstrap.servers": BROKERS, "group.id": "payments", "auto.offset.reset": "earliest"})
producer = Producer({"bootstrap.servers": BROKERS})
consumer.subscribe(["order.placed"])

while True:
    msg = consumer.poll(1.0)
    if msg is None or msg.error():
        continue
    order = json.loads(msg.value())
    r = httpx.post(f"{PAYGRID}/charges", json={"reference": order["orderId"], "amount": order["totalCents"]})
    if r.status_code == 200:
        producer.produce("payment.completed", key=order["orderId"], value=json.dumps({"orderId": order["orderId"]}))
    else:
        # No failure event yet: failed payments are handled by hand from the PayGrid dashboard.
        print("payment failed", order["orderId"], r.status_code)
    producer.flush()
    consumer.commit(msg)
