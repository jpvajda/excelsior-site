import { readFileSync } from "node:fs";
import worker from "../checkout/index.js";
import { expect, test } from "@playwright/test";

function tomlValue(key) {
  const toml = readFileSync("checkout/wrangler.toml", "utf8");
  const match = toml.match(new RegExp(`${key} = "([^"]+)"`));
  return match[1];
}

function env() {
  return {
    ALLOWED_ORIGINS: tomlValue("ALLOWED_ORIGINS"),
    SUCCESS_URL: tomlValue("SUCCESS_URL"),
    CANCEL_URL: tomlValue("CANCEL_URL"),
    PRICE_SESSION: tomlValue("PRICE_SESSION"),
    PRICE_PACK_6: tomlValue("PRICE_PACK_6"),
    PRICE_PACK_12: tomlValue("PRICE_PACK_12"),
    STRIPE_SECRET_KEY: "sk_test_x",
  };
}

function post(body, origin = "http://localhost:3000") {
  return new Request("https://checkout.test/", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("local and production pages can call the checkout worker", async () => {
  const origins = tomlValue("ALLOWED_ORIGINS").split(",");
  expect(origins).toEqual([
    "https://excelsior-prt.com",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
  ]);

  for (const origin of origins) {
    const response = await worker.fetch(
      new Request("https://checkout.test/", {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
      }),
      env(),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("X-POSTHOG-WINDOW-ID");
  }
});

test("the browser cannot set the price", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body || "" });
    return new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_test" }), {
      status: 200,
    });
  };

  try {
    const response = await worker.fetch(
      post({ plan: "session", email: "", checkout_hp: "", price: "price_evil", amount: 50 }),
      env(),
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(calls[0].body).toContain(tomlValue("PRICE_SESSION"));
    expect(calls[0].body).not.toContain("price_evil");
    expect(calls[0].body).toContain("{CHECKOUT_SESSION_ID}");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("each plan opens Stripe checkout with a promotion code box", async () => {
  const originalFetch = globalThis.fetch;
  const prices = {
    session: tomlValue("PRICE_SESSION"),
    "pack-6": tomlValue("PRICE_PACK_6"),
    "pack-12": tomlValue("PRICE_PACK_12"),
  };

  try {
    for (const [plan, price] of Object.entries(prices)) {
      const calls = [];
      globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), body: init?.body || "" });
        return new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_new" }), {
          status: 200,
        });
      };

      const response = await worker.fetch(post({ plan, checkout_hp: "" }), env());
      expect(response.status).toBe(200);
      expect((await response.json()).url).toBe("https://checkout.stripe.com/c/pay/cs_new");
      expect(calls).toHaveLength(1);
      expect(calls[0].body).toContain(encodeURIComponent(price));
      expect(calls[0].body).toContain("allow_promotion_codes=true");
      expect(calls[0].body).not.toContain("customer_email");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function executionContext() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(promise);
    },
    done() {
      return Promise.all(pending);
    },
  };
}

function exceptionEvent(calls) {
  const events = calls.filter((call) => String(call.url).includes("/i/v0/e/"));
  expect(events).toHaveLength(1);
  const body = JSON.parse(events[0].body);
  expect(JSON.stringify(body)).not.toContain("@");
  expect(body.api_key).toBe("phc_test");
  expect(body.event).toBe("$exception");
  return body;
}

function logRecord(calls) {
  const logs = calls.filter((call) => String(call.url).includes("/i/v1/logs"));
  expect(logs).toHaveLength(1);
  const body = JSON.parse(logs[0].body);
  expect(JSON.stringify(body)).not.toContain("@");
  expect(body.resourceLogs[0].resource.attributes).toEqual([
    { key: "service.name", value: { stringValue: "excelsior-checkout" } },
    { key: "deployment.environment", value: { stringValue: "production" } },
  ]);
  return body.resourceLogs[0].scopeLogs[0].logRecords[0];
}

test("a stripe error log drops the email", async () => {
  const logs = [];
  const calls = [];
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  const ctx = executionContext();
  console.error = (line) => logs.push(String(line));
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers, body: init?.body || "" });
    return new Response(JSON.stringify({ error: { message: "No such customer buyer@example.com" } }), {
      status: 400,
    });
  };
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    const response = await worker.fetch(post({ plan: "session", checkout_hp: "" }), settings, ctx);
    await ctx.done();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false });
    expect(logs.join("")).not.toContain("@");
    expect(logs.join("")).toContain("400");
    const record = logRecord(calls);
    expect(record.severityText).toBe("ERROR");
    expect(record.body).toEqual({ stringValue: "checkout session finished" });
    expect(record.attributes).toEqual([
      { key: "plan", value: { stringValue: "session" } },
      { key: "status", value: { stringValue: "stripe_error" } },
      { key: "stripe_status", value: { doubleValue: 400 } },
      { key: "error", value: { stringValue: "No such customer [email]" } },
    ]);
    const exception = exceptionEvent(calls);
    expect(exception.distinct_id).toBe("excelsior-checkout");
    expect(exception.properties.$exception_fingerprint).toBe("checkout-stripe");
    expect(exception.properties.$exception_list[0].value).toBe("stripe request failed");
    expect(exception.properties.error).toBe("No such customer [email]");
  } finally {
    console.error = originalError;
    globalThis.fetch = originalFetch;
  }
});

test("a checkout logs the Stripe result", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers, body: init?.body || "" });
      return new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_test" }), { status: 200 });
    };
    const created = await worker.fetch(post({ plan: "pack-6", checkout_hp: "" }), settings, ctx);
    await ctx.done();
    expect(created.status).toBe(200);
    expect(logRecord(calls).attributes).toEqual([
      { key: "plan", value: { stringValue: "pack-6" } },
      { key: "status", value: { stringValue: "created" } },
    ]);
    expect(logRecord(calls).severityText).toBe("INFO");
    expect(calls.filter((call) => String(call.url).includes("/i/v0/e/"))).toHaveLength(0);
    expect(JSON.stringify(calls)).not.toContain("cs_test");

    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), headers: init?.headers, body: init?.body || "" });
      return new Response(JSON.stringify({ id: "cs_test" }), { status: 200 });
    };
    const missing = await worker.fetch(post({ plan: "pack-12", checkout_hp: "" }), settings, ctx);
    await ctx.done();
    expect(missing.status).toBe(502);
    expect(logRecord(calls).severityText).toBe("ERROR");
    expect(logRecord(calls).attributes).toEqual([
      { key: "plan", value: { stringValue: "pack-12" } },
      { key: "status", value: { stringValue: "no_url" } },
    ]);
    expect(exceptionEvent(calls).properties.status).toBe("no_url");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a checkout trace continues the browser traceparent", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";
  const traceId = "cccccccccccccccccccccccccccccccc";
  const parentSpanId = "dddddddddddddddd";
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body || "" });
    return new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_test" }), { status: 200 });
  };

  try {
    const response = await worker.fetch(
      new Request("https://checkout.test/", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
          traceparent: `00-${traceId}-${parentSpanId}-01`,
          "X-POSTHOG-SESSION-ID": "session-2",
        },
        body: JSON.stringify({ plan: "pack-12", checkout_hp: "" }),
      }),
      settings,
      ctx,
    );
    await ctx.done();
    expect(response.status).toBe(200);
    const traces = calls.filter((call) => String(call.url).includes("/i/v1/traces"));
    expect(traces).toHaveLength(1);
    const spans = JSON.parse(traces[0].body).resourceSpans[0].scopeSpans[0].spans;
    expect(spans.map((span) => span.name)).toEqual(["POST /checkout", "stripe"]);
    expect(spans[0].traceId).toBe(traceId);
    expect(spans[0].parentSpanId).toBe(parentSpanId);
    expect(spans[1].parentSpanId).toBe(spans[0].spanId);
    expect(spans[0].attributes).toContainEqual({ key: "plan", value: { stringValue: "pack-12" } });
    expect(spans[0].attributes).toContainEqual({ key: "status", value: { stringValue: "created" } });
    expect(JSON.stringify(spans)).not.toContain("cs_test");
    expect(spans[0].attributes).toContainEqual({ key: "sessionId", value: { stringValue: "session-2" } });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the checkout logs token matches the browser snippet", () => {
  const snippet = readFileSync("shared/posthog.js", "utf8");
  const token = snippet.match(/posthog\.init\('([^']+)'/)[1];
  expect(readFileSync("checkout/wrangler.toml", "utf8")).toContain(`POSTHOG_PROJECT_TOKEN = "${token}"`);
});

test("the starter session has no checkout", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };

  try {
    const starter = await worker.fetch(post({ plan: "starter", checkout_hp: "" }), env());
    expect(starter.status).toBe(400);
    expect(calls).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("only the honeypot field skips Stripe", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };

  try {
    const skipped = await worker.fetch(
      post({ plan: "session", email: "reader@example.com", checkout_hp: "filled" }),
      env(),
    );
    expect(skipped.status).toBe(200);
    expect(calls).toEqual([]);

    const unknown = await worker.fetch(post({ plan: "nope", email: "", checkout_hp: "" }), env());
    expect(unknown.status).toBe(400);
    expect(calls).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
