# PayPal "Pay Now" for the wholesale order form

After a partner submits an order, the confirmation screen shows a **Pay Now** box
with PayPal buttons for the order subtotal (or a deposit, if you set one).
Shipping is never included. If any item is "price on request", the box is hidden
because the amount owed isn't known yet.

The PayPal secret lives only in Apps Script. The web page holds just the public client ID.

## Setup (about 15 minutes)

1. **Get PayPal API credentials.** Sign in at developer.paypal.com with your PayPal
   Business account > Apps & Credentials > Create App. Copy the **Client ID** and
   **Secret**. Start on the **Sandbox** tab to test; switch to **Live** when ready.
2. **Add the PayPal code to Apps Script.** Open the Apps Script project behind the
   form (the one whose /exec URL is `APPS_SCRIPT_URL` in index.html).
   Add a new script file named `PayPal` and paste in `paypal/PayPal.gs`.
3. **Hook it into doPost.** In `Code.gs`, make this the first line inside `doPost(e)`:
   ```js
   var pp = PayPal_handlePost_(e); if (pp) return pp;
   ```
4. **Add Script Properties** (Project Settings > Script Properties):
   | Property | Value |
   |---|---|
   | `PAYPAL_CLIENT_ID` | your Client ID |
   | `PAYPAL_SECRET` | your Secret |
   | `PAYPAL_ENV` | `sandbox` (later `live`) |
   | `PAYPAL_LOG_SHEET_ID` | optional: a Google Sheet ID to log payments in a "PayPal Payments" tab |
5. **Redeploy**: Deploy > Manage deployments > pencil > Version: *New version* > Deploy.
   The /exec URL does not change. Approve the new permission to call external services.
6. **Turn it on in index.html**: in `CONFIG`, set `PAYPAL_CLIENT_ID` to the same Client ID
   (sandbox ID while testing). Optionally set:
   - `PAYPAL_PAY_PERCENT`: 100 = pay in full, 50 = 50% deposit
   - `PAYPAL_FEE_PERCENT`: processing fee added on top (your terms list 3% for cards). 0 = none.
7. **Test** with a sandbox buyer account (developer.paypal.com > Sandbox accounts), then
   switch both the Client ID in index.html and the Script Properties to Live.

## Good to know

- The order reference is sent to PayPal as the invoice ID, so each payment shows which
  order it belongs to, and PayPal refuses a second payment against the same reference.
- The amount comes from the partner's browser. Before shipping, check that the amount
  received in PayPal matches the order (the "PayPal Payments" log makes this quick).
- Payments happen before your team approves the order. If you decline or change an order,
  refund the difference in PayPal.
