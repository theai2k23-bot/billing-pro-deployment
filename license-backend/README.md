# Billing Pro Licence Backend

This service is separate from the Electron desktop package. It owns Razorpay secrets,
the Ed25519 private signing key, payment records, device activations, and the admin API.

## Run locally

1. Copy `.env.example` to `.env`.
2. Set test-mode Razorpay credentials and a private signing key path.
3. Run `npm run license-backend`.

The desktop app requires `LICENSE_BACKEND_URL` to locate this service. It has no
production localhost fallback. Set it to the deployed HTTPS backend URL before
launching the desktop app.

## Required environment

- `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`: test-mode Razorpay credentials.
- `RAZORPAY_WEBHOOK_SECRET`: webhook verification secret.
- `LICENSE_PRIVATE_KEY_PATH`: private Ed25519 key outside the project.
- `LICENSE_BACKEND_DB_PATH`: backend SQLite database path.
- `ADMIN_TOKEN`: long random bearer token for the admin dashboard.
- `LICENSE_PRICE_INR`: price in paise. `249900` is ₹2499.
- `LICENSE_MAX_DEVICES`: maximum active PCs per lifetime licence.

## Production hosting

The included server listens on `127.0.0.1` by default. For a remote deployment,
set `LICENSE_BACKEND_HOST=0.0.0.0` and place the service behind a TLS reverse proxy.
The desktop's `LICENSE_BACKEND_URL` must be the public HTTPS URL, for example:

`LICENSE_BACKEND_URL=https://licensing.example.com`

For local testing only, set `LICENSE_BACKEND_URL=http://127.0.0.1:3200`,
start the backend with `npm run license-backend`, and verify
`http://127.0.0.1:3200/api/health`.

The backend's `/api/health` endpoint can be used for connectivity checks. The
desktop rejects non-HTTPS remote URLs and shows a classified error if the backend
is unavailable, times out, has an invalid certificate, or returns invalid JSON.

The backend verifies payment signatures and the actual captured payment status before
issuing a signed licence. It records duplicate webhook events safely and keeps the
desktop application's public verification key separate from the private signing key.
