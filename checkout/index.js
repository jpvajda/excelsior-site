import { reportException } from "./exceptions.js";
import { reportLog } from "./logs.js";
import { beginTrace, reportTrace } from "./traces.js";

const STRIPE_VERSION = "2026-09-30.endive";
const PLAN_KEYS = {
  session: "PRICE_SESSION",
  "pack-6": "PRICE_PACK_6",
  "pack-12": "PRICE_PACK_12",
};

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function json(body, status, origin, allowed) {
  const headers = { "Content-Type": "application/json" };
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function safeErrorName(detail) {
  let name = "unknown";
  try {
    const parsed = JSON.parse(detail);
    const value = parsed.name || parsed.message || parsed.error?.message || parsed.error?.type;
    if (value) name = String(value);
  } catch {
    name = "unknown";
  }
  return name.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]").slice(0, 120);
}

function traceCheckout(env, ctx, trace, details) {
  const end = Date.now();
  const spans = [
    {
      name: "POST /checkout",
      spanId: trace.spanId,
      parentSpanId: trace.parentSpanId,
      kind: "server",
      startMs: trace.started,
      endMs: end,
      attributes: { status: details.status, plan: details.plan },
      error: details.status === "stripe_error" || details.status === "no_url" || details.status === "error",
    },
  ];
  if (details.stripeMs !== undefined) {
    spans.push({
      name: "stripe",
      parentSpanId: trace.spanId,
      kind: "client",
      startMs: Math.max(trace.started, end - Math.round(details.stripeMs)),
      endMs: end,
      attributes: { status: details.status, plan: details.plan },
      error: details.status !== "created",
    });
  }
  reportTrace(env, ctx, "excelsior-checkout", trace, spans);
}

function exceptionCheckout(env, ctx, details) {
  if (!details) return;
  if (details.status !== "stripe_error" && details.status !== "no_url" && details.status !== "error") return;
  const attributes = { status: details.status };
  if (details.plan) attributes.plan = details.plan;
  if (details.error) attributes.error = details.error;
  reportException(env, ctx, {
    service: "excelsior-checkout",
    fingerprint: "checkout-stripe",
    value: details.status === "error" ? "checkout worker misconfigured" : "stripe request failed",
    attributes,
  });
}

function logCheckout(env, ctx, level, attributes) {
  reportLog(env, ctx, {
    service: "excelsior-checkout",
    level,
    body: "checkout session finished",
    attributes,
  });
}

function integrationId() {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let suffix = "";
  for (const byte of bytes) suffix += letters[byte % 26];
  return `excelsior_checkout_${suffix}`;
}

async function createCheckoutSession(env, params) {
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Stripe-Version": STRIPE_VERSION,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString().replaceAll("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}"),
  });
  const text = await response.text();
  if (!response.ok) {
    const error = new Error("stripe");
    error.status = response.status;
    error.detail = text.slice(0, 300);
    throw error;
  }
  return JSON.parse(text);
}

async function createSession(request, env, ctx, origin, allowed) {
  const trace = beginTrace(request);
  const done = (response, details) => {
    exceptionCheckout(env, ctx, details);
    traceCheckout(env, ctx, trace, details);
    return response;
  };

  let payload;
  try {
    payload = await request.json();
  } catch {
    return done(json({ ok: false }, 400, origin, allowed), { status: "rejected" });
  }

  const checkoutHp = typeof payload.checkout_hp === "string" ? payload.checkout_hp.trim() : "";
  if (checkoutHp) {
    return done(json({ ok: true, url: env.SUCCESS_URL }, 200, origin, allowed), { status: "honeypot" });
  }

  const plan = typeof payload.plan === "string" ? payload.plan : "";
  const priceId = env[PLAN_KEYS[plan]];
  if (!priceId) return done(json({ ok: false }, 400, origin, allowed), { status: "rejected" });

  if (!env.STRIPE_SECRET_KEY || !env.SUCCESS_URL || !env.CANCEL_URL) {
    return done(json({ ok: false }, 500, origin, allowed), { status: "error", plan });
  }

  const started = Date.now();
  try {
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("line_items[0][price]", priceId);
    params.set("line_items[0][quantity]", "1");
    params.set("success_url", `${env.SUCCESS_URL}?session_id={CHECKOUT_SESSION_ID}`);
    params.set("cancel_url", env.CANCEL_URL);
    params.set("allow_promotion_codes", "true");
    params.set("integration_identifier", integrationId());

    const session = await createCheckoutSession(env, params);
    const stripeMs = Date.now() - started;
    if (!session.url) {
      logCheckout(env, ctx, "error", { plan, status: "no_url" });
      return done(json({ ok: false }, 502, origin, allowed), { status: "no_url", plan, stripeMs });
    }
    logCheckout(env, ctx, "info", { plan, status: "created" });
    return done(json({ ok: true, url: session.url }, 200, origin, allowed), { status: "created", plan, stripeMs });
  } catch (error) {
    const errorName = safeErrorName(String(error.detail || ""));
    console.error(
      JSON.stringify({
        stripeStatus: error.status || 0,
        error: errorName,
      }),
    );
    logCheckout(env, ctx, "error", {
      plan,
      status: "stripe_error",
      stripe_status: error.status || 0,
      error: errorName,
    });
    return done(json({ ok: false }, 502, origin, allowed), {
      status: "stripe_error",
      plan,
      stripeMs: Date.now() - started,
      error: errorName,
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    const allowed = allowedOrigins(env);

    if (request.method === "OPTIONS") {
      if (!allowed.includes(origin)) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, traceparent, X-POSTHOG-DISTINCT-ID, X-POSTHOG-SESSION-ID, X-POSTHOG-WINDOW-ID",
          Vary: "Origin",
        },
      });
    }

    if (request.method !== "POST") return json({ ok: false }, 405, origin, allowed);
    if (!allowed.includes(origin)) return json({ ok: false }, 403, origin, allowed);
    return createSession(request, env, ctx, origin, allowed);
  },
};
