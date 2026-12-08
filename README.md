# Zeff's Pizza 🍕

A mobile-first, one-page Margherita preorder site with the original Zeff's Pizza logo. ₪25 per pizza, manual Bit, PayBox or cash payments, and **20 pizzas maximum per pizza night across all customers**.

## Deploy on Vercel

1. Create an [Upstash Redis](https://console.upstash.com/) database (use a dedicated production database).
2. Import this GitHub repository in [Vercel](https://vercel.com/new). Framework preset: **Other**. Root directory: repository root. Leave build and output directory overrides unset.
3. Under project Settings → Environment Variables, add these **server-side** variables to Production:
   - `UPSTASH_REDIS_REST_URL` — the HTTPS REST URL from Upstash.
   - `UPSTASH_REDIS_REST_TOKEN` — the read/write REST token (not the read-only token).
   - `ADMIN_PASSWORD` — a unique, strong, randomly generated password, at least 16 characters; preferably 32 or more. Never commit it.
4. Deploy or redeploy after adding variables. The order page is at `/`, and the admin page at `/admin.html`.
5. Use a separate Redis database for development or previews if you configure those environments. Do not point test deployments at the production database.

The site fails closed if the database is missing or unavailable. A new database starts with ordering closed.

Vercel Hobby is restricted to personal, non-commercial projects; use an appropriate commercial plan or alternative hosting when accepting paid orders. Check the [Vercel fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines) and Upstash pricing/terms.

## Running pizza night

1. Visit `/admin.html` and sign in using ADMIN_PASSWORD.
2. Create a new pizza night with the date/time and a public pickup note. Avoid publishing private home-address details unless intended.
3. Click **Open orders**. Customers can now reserve up to the available quantity.
4. See orders and contact numbers on the admin page; click Refresh to see new reservations. Customers receive an on-screen confirmation number. Customers can transfer via Bit or PayBox after reserving, or pay cash at pickup. Check actual receipt in your app, then use Mark paid in the admin dashboard. No automatic verification or messaging.
5. Cancel an unpaid reservation to restore its quantity, after checking for incoming or late transfers. Paid cancellations are blocked; refunds require separate handling. Close orders manually when needed.
6. Download the CSV before creating a new night. Creating a new night **permanently replaces the previous night's records** and starts closed with 20 pizzas. Keep exported files private and delete customer details when no longer necessary.

## QR code

After deployment, create a QR code for your public Vercel homepage URL (not the admin page). For example, in desktop Chrome, open the homepage, right-click and choose Create QR code for this page. Scan it on another phone before printing.

## Pre-launch checks

- Confirm the public page shows ordering closed initially and opens from the admin page.
- Make a test reservation, verify the admin record and the shared stock count on a second phone.
- Try simultaneous orders totaling more than 20 pizzas; confirm the server rejects the excess.
- Retry the same request ID after an interrupted response; verify no second reservation is created.
- Cancel the test reservation and confirm stock is restored. Verify the admin endpoint rejects unauthenticated requests.
- Verify no customer details are visible via public requests.
- Close the test night, export any needed records and create a real night.
- Confirm applicable food-business permits and safety requirements.

## Architecture

- `index.html`: original responsive design and embedded logo.
- `admin.html`: password-gated administration, CSV export and cancellations.
- `api/orders.js`: Vercel Node.js function. Redis Lua executes stock check and reservation together atomically. The server validates quantities and calculates the price; request IDs support safe retries within a pizza night. No customer data is returned in the public stock response.
- `vercel.json`: deployment settings.

No external npm dependencies. The Redis REST token and admin password stay on the server. Customer names and phones are stored in Redis, not GitHub. This is a small preorder system without CAPTCHA, automated notifications, online payments or sophisticated abuse prevention. Before public promotion, consider bot protection/rate limiting and confirm appropriate privacy practices. No live Vercel/Redis integration test has been performed.

## Bit and PayBox (manual payment)

In Vercel Production environment variables add:

- `PAYMENT_PHONE`: the Israeli mobile number registered to your payment apps. It is shown to customers after reservation; kept out of the public Git repository.
- `BIT_PAYMENT_URL` (optional): your actual personal receiving link copied from Bit's QR/share feature, if permitted for your business use.
- `PAYBOX_PAYMENT_URL` (optional): your actual approved PayBox business payment link, obtained from PayBox.

Redeploy after adding these variables. Without actual payment links, the buttons lead to the official app websites and customers can copy the phone number and amount into the app. A phone number alone cannot be converted to a verified recipient-specific URL. Do not use unverified links. Verify both app accounts receive funds at the configured number and confirm your account permits commercial use.

After reserving, customers see the exact amount and a unique order number to add in the transfer note. Check incoming transfers before selecting Mark paid: Bit, PayBox or cash in admin. Reservations hold stock regardless of payment; there is no automatic expiration. Check for late payments before canceling or resetting a night. Record refunds separately and reconcile orders before starting a new night. Issue required receipts. This setup does not require Grow API credentials. No live transfer or browser integration test has been performed.

## Bank transfer (manual)

Add these five server-side Vercel Production environment variables: `BANK_ACCOUNT_HOLDER`, `BANK_NAME`, `BANK_CODE`, `BANK_BRANCH`, and `BANK_ACCOUNT`. Enter the beneficiary's actual details; never commit private banking details. The bank transfer section appears after a successful reservation only when all five are configured. Customers can copy the account details, amount and order reference, then make the transfer from their own bank. The guide link is not an automatic checkout. Verify funds in your account before using Mark paid: bank transfer. Check for late transfers before canceling reservations. No bank connection or automatic verification is provided. Redeploy and test the displayed beneficiary information before accepting payments.
