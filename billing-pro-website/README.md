# Billing Pro Website

Static, responsive website for Billing Pro, configured for Firebase Hosting.

## Build and local test

```powershell
npm run build
npm run serve
```

Open `http://127.0.0.1:8080`.

## Firebase deploy

The Firebase project is configured as `billing-pro-website-20261222`.

```powershell
firebase deploy --only hosting
```

The public URL is:

`https://billing-pro-website-20261222.web.app`

## Custom domain

1. Open Firebase Console → Hosting.
2. Select **Add custom domain**.
3. Enter the domain and follow the DNS verification instructions.
4. Add the displayed A/TXT records at the domain provider.
5. Wait for certificate provisioning, then verify HTTPS in the browser.

After connecting a domain, update `src/robots.txt` and `src/sitemap.xml` to use
the custom HTTPS domain, rebuild, and redeploy.

## Remaining placeholders

- `[REPLACE_WITH_BUSINESS_EMAIL]`
- `[REPLACE_WITH_BUSINESS_PHONE]`
- `[LEGAL_BUSINESS_NAME]`
- `[REPLACE_WITH_BUSINESS_ADDRESS]`

The website intentionally does not use fake business details. Replace these placeholders before merchant verification.

## Razorpay verification readiness

- [x] Public product name and description
- [x] Implemented feature list
- [x] INR pricing
- [x] Privacy Policy
- [x] Terms & Conditions
- [x] Cancellation & Refund Policy
- [x] HTTPS Firebase Hosting URL
- [ ] Real business email and phone
- [ ] Legal business name and address
- [ ] Razorpay merchant account details
- [ ] Deployed licensing backend and test checkout

The website currently shows ₹999 as requested. The existing desktop licensing
backend defaults to ₹2499 (`249900` paise). Before live checkout, set the backend
`LICENSE_PRICE_INR` to `99900` and verify that the public price and backend price
match.

## Razorpay preparation

`src/config.js` contains only frontend configuration. It does not contain any secret.
Set `licensingApiBaseUrl` to the deployed HTTPS licensing backend and set
`razorpayKeyId` only when the backend order flow is ready. Never place a Razorpay
Key Secret or webhook secret in this folder.

## Razorpay Standard Checkout

The website's Buy Now modal calls the backend endpoints:

- `POST /api/create-order`
- `POST /api/verify-payment`

For local testing:

```powershell
npm run license-backend
cd billing-pro-website
npm run serve
```

Open `http://127.0.0.1:8080`, select **Buy Now**, enter an email and continue.
The local config automatically uses `http://127.0.0.1:3200`.

For production, set `licensingApiBaseUrl` in `src/config.js` to the deployed
HTTPS backend URL and configure `LICENSE_BACKEND_CORS_ORIGINS` on the backend.
The backend returns the public Razorpay Key ID; the Key Secret remains in
`license-backend/.env`.
