/* ===========================================================================
   THE CLEARLY COLLECTIVE: PAYPAL FOR THE WHOLESALE ORDER FORM
   Add this file to the same Apps Script project as Code.gs (the one deployed
   at APPS_SCRIPT_URL). It creates and captures PayPal orders for the
   "Pay Now" box on the confirmation screen, so the PayPal secret stays here
   and never appears in the web page.

   SETUP (see paypal/README.md for the click-by-click version)
   1. Project Settings > Script Properties, add:
        PAYPAL_CLIENT_ID   your app's client ID
        PAYPAL_SECRET      your app's secret
        PAYPAL_ENV         sandbox   (change to live when you go live)
        PAYPAL_LOG_SHEET_ID  optional: ID of a Google Sheet to log payments in
                             (a "PayPal Payments" tab is created for you)
   2. In Code.gs, make this the FIRST line inside doPost(e):
        var pp = PayPal_handlePost_(e); if (pp) return pp;
   3. Deploy > Manage deployments > edit > Version: New version > Deploy.
      (The /exec URL stays the same.)
   ======================================================================== */

var PAYPAL_MAX_AMOUNT = 100000;   // refuse anything above this, in USD

/* Called from doPost. Returns a response for PayPal requests, or null so
   Code.gs carries on with a normal order submission. */
function PayPal_handlePost_(e) {
  var data;
  try { data = JSON.parse(e && e.postData && e.postData.contents || "{}"); } catch (err) { return null; }
  if (!data || (data.action !== "paypalCreate" && data.action !== "paypalCapture")) return null;
  return ContentService.createTextOutput(JSON.stringify(paypalApi(data)))
    .setMimeType(ContentService.MimeType.JSON);
}

/* Also callable with google.script.run.paypalApi(data) when the form is
   served from Apps Script itself. */
function paypalApi(data) {
  try {
    if (data.action === "paypalCreate") return PayPal_create_(data);
    if (data.action === "paypalCapture") return PayPal_capture_(data);
    return { ok: false, error: "Unknown action." };
  } catch (err) {
    console.error(err);
    return { ok: false, error: String(err && err.message || err) };
  }
}

function PayPal_create_(data) {
  var amount = Number(data.amount);
  if (!(amount > 0) || amount > PAYPAL_MAX_AMOUNT) throw new Error("Invalid amount.");
  var ref = String(data.orderId || "").slice(0, 120);
  if (!ref) throw new Error("Missing order reference.");
  var currency = String(data.currency || "USD").toUpperCase();

  var order = PayPal_call_("post", "/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [{
      reference_id: ref,
      invoice_id: ref,            // PayPal refuses a second completed payment with the same invoice ID
      custom_id: ref,
      description: String(data.description || ("Wholesale order " + ref)).slice(0, 127),
      soft_descriptor: "CLEARLY COLLECT",
      amount: { currency_code: currency, value: amount.toFixed(2) }
    }]
  });
  PayPal_log_([new Date(), ref, String(data.storeName || ""), String(data.contactEmail || ""),
    "CREATED", amount.toFixed(2), currency, order.id, ""]);
  return { ok: true, paypalOrderId: order.id };
}

function PayPal_capture_(data) {
  var id = String(data.paypalOrderId || "");
  if (!/^[A-Z0-9]{5,40}$/i.test(id)) throw new Error("Invalid PayPal order ID.");
  var res = PayPal_call_("post", "/v2/checkout/orders/" + id + "/capture", {});
  var unit = res.purchase_units && res.purchase_units[0] || {};
  var cap = unit.payments && unit.payments.captures && unit.payments.captures[0] || {};
  var amt = cap.amount || {};
  PayPal_log_([new Date(), unit.reference_id || String(data.orderId || ""), "",
    res.payer && res.payer.email_address || "", cap.status || res.status,
    amt.value || "", amt.currency_code || "", id, cap.id || ""]);
  return { ok: true, status: cap.status || res.status, amount: amt.value, captureId: cap.id };
}

/* ---------- PayPal REST helpers ---------- */
function PayPal_base_() {
  var env = (PropertiesService.getScriptProperties().getProperty("PAYPAL_ENV") || "sandbox").toLowerCase();
  return env === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
}

function PayPal_token_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get("paypal_token_" + PayPal_base_());
  if (hit) return hit;
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("PAYPAL_CLIENT_ID"), secret = props.getProperty("PAYPAL_SECRET");
  if (!id || !secret) throw new Error("PayPal is not set up yet (Script Properties).");
  var res = UrlFetchApp.fetch(PayPal_base_() + "/v1/oauth2/token", {
    method: "post",
    headers: { Authorization: "Basic " + Utilities.base64Encode(id + ":" + secret) },
    payload: { grant_type: "client_credentials" },
    muteHttpExceptions: true
  });
  var body = JSON.parse(res.getContentText() || "{}");
  if (res.getResponseCode() >= 300 || !body.access_token) throw new Error("PayPal sign-in failed.");
  cache.put("paypal_token_" + PayPal_base_(), body.access_token,
    Math.max(60, Math.min(21600, (body.expires_in || 3600) - 300)));
  return body.access_token;
}

function PayPal_call_(method, path, payload) {
  var res = UrlFetchApp.fetch(PayPal_base_() + path, {
    method: method,
    contentType: "application/json",
    headers: { Authorization: "Bearer " + PayPal_token_(), "PayPal-Request-Id": Utilities.getUuid() },
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  });
  var body = {};
  try { body = JSON.parse(res.getContentText() || "{}"); } catch (e) {}
  if (res.getResponseCode() >= 300) {
    var issue = body.details && body.details[0] && body.details[0].issue;
    console.error("PayPal " + path + " " + res.getResponseCode() + " " + res.getContentText());
    throw new Error(issue === "DUPLICATE_INVOICE_ID" ? "This order has already been paid."
      : "PayPal error" + (issue ? ": " + issue : "") + ".");
  }
  return body;
}

/* ---------- payment log ---------- */
function PayPal_log_(row) {
  try {
    var sheetId = PropertiesService.getScriptProperties().getProperty("PAYPAL_LOG_SHEET_ID");
    var ss = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return;
    var sh = ss.getSheetByName("PayPal Payments");
    if (!sh) {
      sh = ss.insertSheet("PayPal Payments");
      sh.appendRow(["Time", "Order Reference", "Store", "Email", "Status", "Amount", "Currency",
        "PayPal Order ID", "PayPal Capture ID"]);
      sh.setFrozenRows(1);
    }
    sh.appendRow(row);
  } catch (err) {
    console.error("PayPal log failed: " + err);
  }
}
