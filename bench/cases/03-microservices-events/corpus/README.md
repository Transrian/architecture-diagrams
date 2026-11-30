# Quillmart platform

Quillmart (fictional) sells stationery online. The shop runs as six services on one
Kubernetes cluster, plus Kafka and PostgreSQL operated by the platform team.

| Service | Language | Owns | Namespace |
|---|---|---|---|
| `storefront` | TypeScript (Node) | web pages, login session | `shop` |
| `catalog-service` | Go | products, prices | `shop` |
| `order-service` | TypeScript (Node) | orders and their status | `shop` |
| `payment-service` | Python | card payments through PayGrid | `shop` |
| `inventory-service` | Go | stock levels, reservations | `fulfilment` |
| `notification-service` | Python | customer e-mails | `fulfilment` |

Kafka (KRaft mode, no ZooKeeper) and the shared PostgreSQL server live in the `platform`
namespace. `catalog-service`, `order-service` and `inventory-service` each have their own
database on that server; `payment-service` and `notification-service` are stateless.

## How services talk

**Synchronous (HTTP/JSON inside the cluster):**

- `storefront` renders product pages with data from `catalog-service` (`GET /products`).
- `storefront` places orders by calling `order-service` (`POST /orders`) with the customer's
  access token as a Bearer token.
- `order-service` asks `catalog-service` for the current price of each line before accepting an
  order (`GET /products/{sku}`).
- `payment-service` charges cards through the PayGrid API (`api.paygrid.example`).
- `notification-service` sends e-mails through the SMTP relay `smtp.mailrelay.example`.

**Asynchronous (Kafka):** see `asyncapi.yaml` for the topics, producers and consumers. Services
never call each other to report progress on an order; they publish events instead.

## Login

Customers log in with **Quillmart ID**, our identity provider at `id.example` (OpenID Connect,
authorization code flow with PKCE). The storefront is the OIDC client
(`client_id=storefront`); see `services/storefront/auth.ts`. After the callback, the storefront
keeps the tokens in its server-side session and forwards the access token to `order-service`,
which verifies the JWT signature against the provider's JWKS (`https://id.example/.well-known/jwks.json`).
`catalog-service` is public and does not check tokens.

## Exposure

Only the `shop` Ingress (`k8s/ingress.yaml`) is reachable from the Internet, on
`shop.quillmart.example`. Besides the storefront pages, `/api/catalog` and `/api/orders` are
routed directly to their services because the mobile app (separate repository) calls them.
Everything else is cluster-internal (`ClusterIP` services only).

For local development, `docker-compose.yml` publishes more ports on localhost (Kafka, the
database, a Kafka UI); none of this exists in the cluster.
