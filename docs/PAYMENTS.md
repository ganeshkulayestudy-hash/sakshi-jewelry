# Payments (Razorpay) — setup guide

Razorpay is built into Sakshi Jewelry. Customers pay with **UPI, cards, net-banking and wallets** in Razorpay's own secure window.
**Card/UPI details never touch your server** — only a signed "paid" confirmation does. Cash on Delivery (up to ₹25,000) also works.

## 1. Test first (no real money)
1. Create a free account at https://razorpay.com and stay in **Test Mode** (toggle at the top of the dashboard).
2. Dashboard -> Account & Settings -> **API Keys** -> Generate Test Key. Copy the Key ID and Key Secret (the secret is shown once).
3. Copy `.env.example` to `.env` and fill in:
   ```
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxx
   RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxx
   RAZORPAY_WEBHOOK_SECRET=any-long-random-phrase-you-choose
   ```
4. Run `npm run check-payments -- --live`. It lists anything wrong and confirms Razorpay accepts your keys (no charge, nothing created).
5. Start the store (`npm start`), add an item, choose **Pay online**. Use Razorpay's test UPI/cards from
   https://razorpay.com/docs/payments/payments/test-card-upi-details/ .

## 2. Webhook (important — this is the safety net)
Dashboard -> Account & Settings -> **Webhooks** -> Add:
- URL: `https://YOUR-DOMAIN/api/payments/webhook`  (must be public HTTPS; for local testing use a tunnel such as Cloudflare Tunnel)
- Secret: exactly the `RAZORPAY_WEBHOOK_SECRET` you chose
- Events: `payment.captured`, `payment.authorized`, `payment.failed`, `refund.processed`

Without the webhook the store still works: every 5 minutes it asks Razorpay about unpaid orders and recovers any that were paid
(e.g. customer's phone lost signal after paying). An order is **never cancelled while Razorpay shows a payment for it**.

## 3. Going live
1. Complete Razorpay **KYC / business activation** (PAN, bank account, website with policy pages).
2. Generate **Live** keys; put them in the server's `.env` (never in git, never in chat). Set `NODE_ENV=production`, `SITE_URL=https://your-domain`.
3. Recreate the webhook in Live mode (test and live webhooks are separate).
4. In Razorpay Settings keep **Auto-capture ON** (the store also captures "authorized" payments automatically as a backup).
5. Run `npm run check-payments -- --live` again. Place one small real order, then refund it from the admin panel.

## 4. Refunds
Admin panel -> Orders -> **Refund ₹…** on a paid online order. This returns the full amount to the customer's original payment method
(Razorpay normally takes 5–7 working days), marks the order *refunded*, and puts unshipped items back in stock.
Partial refunds: do them in the Razorpay dashboard.

## What protects the money
| Risk | Defence |
|---|---|
| Customer edits the price in the browser | Prices come only from the database; the Razorpay order is created server-side |
| Fake "payment successful" message | HMAC-SHA256 signature check with your secret (`order_id|payment_id`) |
| Someone confirms another person's order | Order must belong to the logged-in user |
| Forged / replayed webhooks | Signature on raw body + event-id replay table + amount must equal our total |
| Customer paid but browser closed | Webhook + 5-minute reconciliation with Razorpay |
| Double refund | Per-order lock + Razorpay rejects over-refunds + status check |
| Keys leaking | Secret lives only in `.env` on the server; never sent to the browser; the `.env` file is git-ignored |

## Other gateways
Razorpay is the one wired in. Cashfree, PayU or Stripe can be added later using the same pattern (create order server-side, verify signature, webhook) —
`server/razorpay.js` and `server/routes/payments.js` are the only files involved.
