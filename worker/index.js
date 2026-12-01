import { reportException } from "./exceptions.js";
import { reportLog } from "./logs.js";
import { reportSignup } from "./metrics.js";
import { beginTrace, reportTrace } from "./traces.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function exceptionSignup(env, ctx, outcome) {
  if (!outcome) return;
  if (outcome.resend && (outcome.resend.status === "error" || outcome.resend.status === "network")) {
    reportException(env, ctx, {
      service: "excelsior-signup",
      fingerprint: "signup-resend",
      value: "resend request failed",
      attributes: { status: outcome.resend.status },
    });
    return;
  }
  if (outcome.status === "error") {
    reportException(env, ctx, {
      service: "excelsior-signup",
      fingerprint: "signup-worker",
      value: "signup worker misconfigured",
      attributes: { status: "error" },
    });
  }
}

function logSignup(env, ctx, outcome) {
  if (!outcome) return;
  if (outcome.resend) {
    const status = outcome.resend.status;
    const failed = status === "error" || status === "network";
    reportLog(env, ctx, {
      service: "excelsior-signup",
      level: failed ? "error" : "info",
      body: "signup resend finished",
      attributes: {
        status,
        duration_ms: Math.round(outcome.resend.ms),
      },
    });
  }
  if (outcome.status === "honeypot" || outcome.status === "rate_limited") {
    reportLog(env, ctx, {
      service: "excelsior-signup",
      level: "warn",
      body: "signup blocked",
      attributes: { status: outcome.status },
    });
  }
}

function traceSignup(env, ctx, trace, outcome) {
  const end = Date.now();
  const spans = [
    {
      name: "POST /signup",
      spanId: trace.spanId,
      parentSpanId: trace.parentSpanId,
      kind: "server",
      startMs: trace.started,
      endMs: end,
      attributes: { status: outcome.status },
      error: outcome.status === "error",
    },
  ];
  if (outcome.resend) {
    const failed = outcome.resend.status === "error" || outcome.resend.status === "network";
    spans.push({
      name: "resend",
      parentSpanId: trace.spanId,
      kind: "client",
      startMs: Math.max(trace.started, end - Math.round(outcome.resend.ms)),
      endMs: end,
      attributes: { status: outcome.resend.status },
      error: failed,
    });
  }
  reportTrace(env, ctx, "excelsior-signup", trace, spans);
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

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    const allowed = allowedOrigins(env);
    const trace = beginTrace(request);
    const finish = (response, outcome) => {
      reportSignup(env, ctx, outcome);
      logSignup(env, ctx, outcome);
      exceptionSignup(env, ctx, outcome);
      traceSignup(env, ctx, trace, outcome);
      return response;
    };

    if (request.method === "OPTIONS") {
      if (!allowed.includes(origin)) {
        return new Response(null, { status: 403 });
      }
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

    if (request.method !== "POST") {
      return json({ ok: false }, 405, origin, allowed);
    }

    if (!allowed.includes(origin)) {
      return finish(json({ ok: false }, 403, origin, allowed), { status: "rejected" });
    }

    if (!env.SIGNUP_RATE_LIMITER || typeof env.SIGNUP_RATE_LIMITER.limit !== "function") {
      return finish(json({ ok: false }, 500, origin, allowed), { status: "error" });
    }
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.SIGNUP_RATE_LIMITER.limit({ key: ip });
    if (!success) return finish(json({ ok: false }, 429, origin, allowed), { status: "rate_limited" });

    let payload;
    try {
      payload = await request.json();
    } catch {
      return finish(json({ ok: false }, 400, origin, allowed), { status: "rejected" });
    }

    const signupHp = typeof payload.signup_hp === "string" ? payload.signup_hp.trim() : "";
    if (signupHp) {
      return finish(json({ ok: true }, 200, origin, allowed), { status: "honeypot" });
    }

    const email = typeof payload.email === "string" ? payload.email.trim() : "";
    if (!EMAIL.test(email) || email.length > 320) {
      return finish(json({ ok: false }, 400, origin, allowed), { status: "rejected" });
    }

    if (!env.RESEND_API_KEY || !env.SEGMENT_ID) {
      return finish(json({ ok: false }, 500, origin, allowed), { status: "error" });
    }

    let resendResponse;
    const started = performance.now();
    try {
      resendResponse = await fetch("https://api.resend.com/contacts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          segments: [{ id: env.SEGMENT_ID }],
        }),
      });
    } catch {
      return finish(json({ ok: false }, 502, origin, allowed), {
        status: "error",
        resend: { status: "network", ms: performance.now() - started },
      });
    }
    const resendMs = performance.now() - started;

    if (resendResponse.ok) {
      return finish(json({ ok: true }, 200, origin, allowed), {
        status: "accepted",
        resend: { status: "ok", ms: resendMs },
      });
    }

    const detail = await resendResponse.text();
    if (resendResponse.status === 409 || detail.toLowerCase().includes("already exists")) {
      return finish(json({ ok: true }, 200, origin, allowed), {
        status: "accepted",
        resend: { status: "exists", ms: resendMs },
      });
    }

    console.log(
      JSON.stringify({
        resendStatus: resendResponse.status,
        error: safeErrorName(detail),
      }),
    );
    return finish(json({ ok: false }, 502, origin, allowed), {
      status: "error",
      resend: { status: "error", ms: resendMs },
    });
  },
};
