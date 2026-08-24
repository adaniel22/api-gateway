# api-gateway

The single entry point for the webshop frontend. It is one component of the stack orchestrated by [shop-infra](https://github.com/adaniel22/shop-infra).

## Overview

The gateway has two responsibilities and **no database**:

1. **Reverse proxy.** It forwards requests to the right backend service by its Docker network hostname — `auth-service:3000`, `catalog-service:3001`, `order-service:3002` — so the frontend only ever talks to one origin.
2. **JWT validation at the edge.** Protected routes are checked here before anything is forwarded, using the same `JWT_SECRET` as `auth-service`. A missing, malformed or expired token is rejected with a 401 at the gateway; the backend is never contacted.

CORS is enabled for the frontend origin only (`http://localhost:5173`).

## Routing

Two mechanisms are in play. `/api/auth` and `/api/products` are handled by `http-proxy-middleware` (`pathFilter` + `pathRewrite`), which streams the request through untouched. `/api/orders` is handled by a gateway controller that validates the token and then forwards the call with axios.

| Route | Auth at gateway | Handling | Goes to |
| --- | --- | --- | --- |
| `GET /health` | public | gateway controller | — (returns `{ status: 'ok', service: 'api-gateway' }`) |
| `/api/auth/*` | public | proxy (`^/api/auth` → `/auth`) | `AUTH_SERVICE_URL` — login, registration, refresh |
| `/api/products/*` | public | proxy (`^/api/products` → `/products`) | `CATALOG_SERVICE_URL` — catalog browsing |
| `GET /api/orders` | **JWT required** | controller → axios | `ORDER_SERVICE_URL` `GET /orders` |
| `POST /api/orders` | **JWT required** | controller → axios | `ORDER_SERVICE_URL` `POST /orders` |

Only these two order routes are exposed today — there is no `/api/orders/:id` at the gateway.

The proxy rules use `pathFilter` rather than an Express mount path on purpose: a mount path is stripped by Express before the middleware runs, which would leave the `pathRewrite` patterns with nothing to match.

### `/api/auth/profile`

`AuthController` defines a JWT-guarded `GET /api/auth/profile` that forwards to `auth-service`. In practice the `/api/auth` proxy middleware matches first and the request is proxied straight through, so **the guard on that route never runs** and the gateway does not validate the token for it. The request is still rejected downstream — `auth-service` guards its own `GET /auth/profile` — so the caller sees a 401 either way, just enforced one hop later. The controller route is effectively dead code; either narrowing the proxy filter or deleting the route would make the intent explicit.

## Security model — deliberate trade-offs

**The gateway validates authenticity, not authorization.** The JWT strategy verifies the signature and expiry against `JWT_SECRET` and extracts `{ userId, email }`. It does not check *which* user may touch *which* resource: any authenticated user can currently read or create any order. Per-user authorization is a planned improvement, and it belongs in `order-service`, which owns the data.

**The gateway is the security boundary.** The backend services are not individually protected — `catalog-service` and `order-service` have no guards of their own, and `auth-service` guards only its user routes. Anything that can reach the Docker network directly bypasses these checks entirely. That is acceptable while the services are only reachable through the gateway, but it means the services must not be exposed publicly as they stand.

**`JWT_SECRET` must be identical** here and in `auth-service`. The gateway verifies tokens the auth service signed; a mismatch rejects every token.

## Tech stack

- NestJS 11 (TypeScript)
- `http-proxy-middleware` for reverse proxying
- Passport + `passport-jwt` for edge token validation
- `@nestjs/axios` for the forwarded order calls
- Docker (Node 24 Alpine) — no database

## Running this service

Normally you do not start this service on its own — it runs as part of the Docker Compose stack in [shop-infra](https://github.com/adaniel22/shop-infra), which starts the backend services and injects the environment variables. See that repo for the full setup. In the stack the gateway listens on port **8080**, and it is the only service the frontend needs.

Configuration comes from environment variables; `.env.example` lists all of them:

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port (defaults to 8080). |
| `JWT_SECRET` | Token verification key — must match `auth-service`. |
| `AUTH_SERVICE_URL` | e.g. `http://auth-service:3000` |
| `CATALOG_SERVICE_URL` | e.g. `http://catalog-service:3001` |
| `ORDER_SERVICE_URL` | e.g. `http://order-service:3002` |

Copy `.env.example` to `.env` and fill in your own values — never commit real secrets.

For local development against running backend services:

```bash
npm install
npm run start:dev     # http://localhost:8080
```

Tests:

```bash
npm test
```
