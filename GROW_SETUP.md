# Grow / Bit sandbox setup — Zeff's Pizza

This branch is a **test integration only**, deliberately hardcoded to Grow's sandbox. Keep main as the current pay-at-pickup site. Do not merge/deploy this branch as a live paid store.

## Owner steps

- Register with Grow (https://grow.business/join-us/) and request Bit online payments and regular payment API sandbox access. Grow must issue merchant-specific identifiers.
- Import the branch as a separate Vercel test project; use a separate Redis database and existing variables UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, ADMIN_PASSWORD.
- Set server-only variables GROW_USER_ID, GROW_PAGE_CODE, GROW_SITE_URL (the exact public HTTPS origin, no path), GROW_SANDBOX_ENABLED=true. Never commit tokens or merchant credentials. Ensure the test callback is publicly reachable; no Vercel preview authentication blocking it.
- Open the admin page, create a test night and open orders. Use Grow-approved test credentials and test scenarios only.

## Implemented

- Hosted checkout initiation with server-calculated totals; atomically reserves inventory before contacting Grow.
- Unique request IDs; no duplicate checkout creation on retry after ambiguous failures.
- A return page polls server-side status; a redirect never counts as proof of payment.
- Callback matches stored provider process details and amount, independently requests transaction info, checks paid status and marks the order confirmed, then acknowledges Grow.
- Isolated sandbox inventory key. Pending and paid reservations count toward 20; paid/cancelled orders cannot be automatically released.
- No card data collected directly on the pizza site.

## Blocking validation and production work

No live API or sandbox integration test has been run. Grow's public reference does not expose a complete getTransactionInfo response example; validate its exact shape and status codes, the regular-payment approval payload, the callback's actual content type and parsing, and Bit availability with the sandbox account. If the lookup shape differs the integration fails closed. Ensure webhook retries work, including a callback arriving before checkout details are stored, and verify paid orders only become confirmed once.

Pending/ambiguous payment holds do not auto-expire: Grow must document a checkout expiry or invalidation mechanism that prevents late payment before inventory can safely be released. In sandbox, use a fresh dedicated database or have an operator reconcile and reset test records. Paid cancellations/refunds are not implemented. Do not use for real money until reconciliation, expiration, refund and abuse-prevention handling has been tested. Verify rate limiting, customer-data retention, simultaneous checkout races, duplicate callbacks, canceled checkout, lost response, wrong amount, bad token, and mobile Bit flow. Obtain Grow production approval before switching to production endpoints and credentials; keep test and production stores separated.

References:
- https://developers.grow.business/reference/create-payment-process
- https://developers.grow.business/reference/regular-payment-response
- https://developers.grow.business/reference/server-response
- https://developers.grow.business/reference/get-transaction-info
- https://developers.grow.business/reference/live-environment
