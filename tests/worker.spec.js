import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
import { expect, test } from "@playwright/test";

function allowedOrigins() {
  const toml = readFileSync("worker/wrangler.toml", "utf8");
  const match = toml.match(/ALLOWED_ORIGINS = "([^"]+)"/);
  return match[1];
}

function limiter(limit = 10) {
  const counts = new Map();
  return {
    async limit({ key }) {
      const next = (counts.get(key) || 0) + 1;
      counts.set(key, next);
      return { success: next <= limit };
    },
  };
}

function env() {
  return {
    ALLOWED_ORIGINS: allowedOrigins(),
    SEGMENT_ID: "461c1f7e-405b-44e4-a778-5650d710e8c5",
    RESEND_API_KEY: "test-key",
    SIGNUP_RATE_LIMITER: limiter(),
  };
}

function post(body, ip = "203.0.113.10") {
  return new Request("https://signup.test/", {
    method: "POST",
    headers: {
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
    },
    body: JSON.stringify(body),
  });
}

test("local and production pages can call the signup worker", async () => {
  const origins = allowedOrigins().split(",");
  expect(origins).toEqual([
    "https://excelsior-prt.com",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
  ]);

  for (const origin of origins) {
    const response = await worker.fetch(
      new Request("https://signup.test/", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type",
        },
      }),
      env(),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("X-POSTHOG-WINDOW-ID");
  }

  const blocked = await worker.fetch(
    new Request("https://signup.test/", {
      method: "OPTIONS",
      headers: { Origin: "https://example.com", "Access-Control-Request-Method": "POST" },
    }),
    env(),
  );
  expect(blocked.status).toBe(403);
  expect(blocked.headers.get("Access-Control-Allow-Origin")).toBeNull();
});

test("only the honeypot field skips Resend", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response("{}", { status: 200 });
  };

  try {
    const skipped = await worker.fetch(
      post({ email: "reader@example.com", signup_hp: "filled" }),
      env(),
    );
    expect(skipped.status).toBe(200);
    expect(calls).toEqual([]);

    const sent = await worker.fetch(
      post({ email: "reader@example.com", signup_hp: "", company: "Autofill Co" }),
      env(),
    );
    expect(sent.status).toBe(200);
    expect(calls).toEqual([
      {
        url: "https://api.resend.com/contacts",
        body: {
          email: "reader@example.com",
          segments: [{ id: "461c1f7e-405b-44e4-a778-5650d710e8c5" }],
        },
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the eleventh signup from one address is refused", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response("{}", { status: 200 });
  };

  try {
    const settings = env();
    for (let n = 0; n < 10; n += 1) {
      const response = await worker.fetch(
        post({ email: `reader${n}@example.com`, signup_hp: "" }, "203.0.113.11"),
        settings,
      );
      expect(response.status).toBe(200);
    }
    expect(calls).toHaveLength(10);

    const blocked = await worker.fetch(
      post({ email: "reader11@example.com", signup_hp: "" }, "203.0.113.11"),
      settings,
    );
    expect(blocked.status).toBe(429);
    expect(calls).toHaveLength(10);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a resend error log drops the email", async () => {
  const logs = [];
  const originalLog = console.log;
  const originalFetch = globalThis.fetch;
  console.log = (line) => logs.push(String(line));
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ name: "validation_error", message: "Invalid reader@example.com" }), {
      status: 422,
    });

  try {
    const response = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), env());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false });
    expect(logs.join("")).not.toContain("@");
    expect(logs.join("")).toContain("422");
  } finally {
    console.log = originalLog;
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

function metricsBody(calls) {
  const metrics = calls.filter((call) => String(call.url).includes("/i/v1/metrics"));
  expect(metrics).toHaveLength(1);
  expect(metrics[0].headers.Authorization).toBe("Bearer phc_test");
  const body = JSON.parse(metrics[0].body);
  expect(JSON.stringify(body)).not.toContain("@");
  return body.resourceMetrics[0].scopeMetrics[0].metrics;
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
  expect(logs[0].headers.Authorization).toBe("Bearer phc_test");
  const body = JSON.parse(logs[0].body);
  expect(JSON.stringify(body)).not.toContain("@");
  expect(body.resourceLogs[0].resource.attributes).toEqual([
    { key: "service.name", value: { stringValue: "excelsior-signup" } },
    { key: "deployment.environment", value: { stringValue: "production" } },
  ]);
  return body.resourceLogs[0].scopeLogs[0].logRecords[0];
}

test("an accepted signup reports the request and the Resend duration", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return new Response("{}", { status: 200 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    const response = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), settings, ctx);
    await ctx.done();
    expect(response.status).toBe(200);
    const metrics = metricsBody(calls);
    expect(metrics.map((metric) => metric.name)).toEqual(["signup.requests", "signup.resend.duration"]);
    expect(metrics[0].sum.dataPoints[0].attributes).toEqual([
      { key: "status", value: { stringValue: "accepted" } },
    ]);
    const duration = metrics[1].histogram.dataPoints[0];
    expect(metrics[1].unit).toBe("ms");
    expect(duration.attributes).toEqual([{ key: "status", value: { stringValue: "ok" } }]);
    expect(duration.count).toBe(1);
    expect(duration.bucketCounts.reduce((sum, count) => sum + count, 0)).toBe(1);
    const record = logRecord(calls);
    expect(calls.filter((call) => String(call.url).includes("/i/v0/e/"))).toHaveLength(0);
    expect(record.severityText).toBe("INFO");
    expect(record.body).toEqual({ stringValue: "signup resend finished" });
    expect(record.attributes).toContainEqual({ key: "status", value: { stringValue: "ok" } });
    expect(record.attributes.find((item) => item.key === "duration_ms").value.doubleValue).toBeGreaterThanOrEqual(0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a honeypot signup is counted and does not time Resend", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return new Response("{}", { status: 200 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    const response = await worker.fetch(
      post({ email: "reader@example.com", signup_hp: "filled" }),
      settings,
      ctx,
    );
    await ctx.done();
    expect(response.status).toBe(200);
    expect(calls.map((call) => String(call.url))).toEqual([
      "https://us.i.posthog.com/i/v1/metrics",
      "https://us.i.posthog.com/i/v1/logs",
      "https://us.i.posthog.com/i/v1/traces",
    ]);
    const metrics = metricsBody(calls);
    expect(metrics.map((metric) => metric.name)).toEqual(["signup.requests"]);
    expect(metrics[0].sum.dataPoints[0].attributes).toEqual([
      { key: "status", value: { stringValue: "honeypot" } },
    ]);
    const record = logRecord(calls);
    expect(record.severityText).toBe("WARN");
    expect(record.body).toEqual({ stringValue: "signup blocked" });
    expect(record.attributes).toEqual([{ key: "status", value: { stringValue: "honeypot" } }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a rate limited signup is counted and does not call Resend", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return new Response("{}", { status: 200 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";
  settings.SIGNUP_RATE_LIMITER = limiter(0);

  try {
    const response = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), settings, ctx);
    await ctx.done();
    expect(response.status).toBe(429);
    expect(calls.map((call) => String(call.url))).toEqual([
      "https://us.i.posthog.com/i/v1/metrics",
      "https://us.i.posthog.com/i/v1/logs",
      "https://us.i.posthog.com/i/v1/traces",
    ]);
    const metrics = metricsBody(calls);
    expect(metrics[0].sum.dataPoints[0].attributes).toEqual([
      { key: "status", value: { stringValue: "rate_limited" } },
    ]);
    const record = logRecord(calls);
    expect(record.severityText).toBe("WARN");
    expect(record.body).toEqual({ stringValue: "signup blocked" });
    expect(record.attributes).toEqual([{ key: "status", value: { stringValue: "rate_limited" } }]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a Resend failure still reports duration and drops the email", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return new Response(JSON.stringify({ message: "Invalid reader@example.com" }), { status: 422 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    const response = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), settings, ctx);
    await ctx.done();
    expect(response.status).toBe(502);
    const metrics = metricsBody(calls);
    expect(metrics[0].sum.dataPoints[0].attributes).toEqual([
      { key: "status", value: { stringValue: "error" } },
    ]);
    expect(metrics[1].histogram.dataPoints[0].attributes).toEqual([
      { key: "status", value: { stringValue: "error" } },
    ]);
    const record = logRecord(calls);
    expect(record.severityText).toBe("ERROR");
    expect(record.body).toEqual({ stringValue: "signup resend finished" });
    expect(record.attributes).toContainEqual({ key: "status", value: { stringValue: "error" } });
    const exception = exceptionEvent(calls);
    expect(exception.distinct_id).toBe("excelsior-signup");
    expect(exception.properties.$exception_fingerprint).toBe("signup-resend");
    expect(exception.properties.$exception_list[0].value).toBe("resend request failed");
    expect(exception.properties.status).toBe("error");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("an existing contact and a network failure are logged without the email", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init?.headers, body: init?.body });
    if (String(url).includes("api.resend.com")) {
      return new Response(JSON.stringify({ message: "Contact reader@example.com already exists" }), { status: 409 });
    }
    return new Response("{}", { status: 200 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";

  try {
    const exists = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), settings, ctx);
    await ctx.done();
    expect(exists.status).toBe(200);
    expect(logRecord(calls).attributes).toContainEqual({ key: "status", value: { stringValue: "exists" } });

    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      calls.push({ url, headers: init?.headers, body: init?.body });
      if (String(url).includes("api.resend.com")) throw new Error("socket");
      return new Response("{}", { status: 200 });
    };
    const failed = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }, "203.0.113.11"), settings, ctx);
    await ctx.done();
    expect(failed.status).toBe(502);
    const record = logRecord(calls);
    expect(record.severityText).toBe("ERROR");
    expect(record.attributes).toContainEqual({ key: "status", value: { stringValue: "network" } });
    expect(exceptionEvent(calls).properties.status).toBe("network");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a signup trace continues the browser traceparent", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body });
    if (String(url).includes("api.resend.com")) return new Response("{}", { status: 200 });
    return new Response("{}", { status: 200 });
  };
  const ctx = executionContext();
  const settings = env();
  settings.POSTHOG_PROJECT_TOKEN = "phc_test";
  const traceId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const parentSpanId = "bbbbbbbbbbbbbbbb";

  try {
    const response = await worker.fetch(
      new Request("https://signup.test/", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.20",
          traceparent: `00-${traceId}-${parentSpanId}-01`,
          "X-POSTHOG-DISTINCT-ID": "reader@example.com",
          "X-POSTHOG-SESSION-ID": "session-1",
        },
        body: JSON.stringify({ email: "reader@example.com", signup_hp: "" }),
      }),
      settings,
      ctx,
    );
    await ctx.done();
    expect(response.status).toBe(200);
    const traces = calls.filter((call) => call.url.includes("/i/v1/traces"));
    expect(traces).toHaveLength(1);
    const body = JSON.parse(traces[0].body);
    expect(JSON.stringify(body)).not.toContain("@");
    const spans = body.resourceSpans[0].scopeSpans[0].spans;
    expect(spans.map((span) => span.name)).toEqual(["POST /signup", "resend"]);
    expect(spans[0].traceId).toBe(traceId);
    expect(spans[0].parentSpanId).toBe(parentSpanId);
    expect(spans[1].parentSpanId).toBe(spans[0].spanId);
    expect(spans[1].traceId).toBe(traceId);
    expect(spans[0].attributes).toContainEqual({ key: "sessionId", value: { stringValue: "session-1" } });
    expect(spans[0].attributes).toContainEqual({ key: "status", value: { stringValue: "accepted" } });
    expect(JSON.stringify(spans[0].attributes)).not.toContain("posthogDistinctId");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the signup metrics token matches the browser snippet", () => {
  const toml = readFileSync("worker/wrangler.toml", "utf8");
  const snippet = readFileSync("shared/posthog.js", "utf8");
  const token = snippet.match(/posthog\.init\('([^']+)'/)[1];
  expect(toml).toContain(`POSTHOG_PROJECT_TOKEN = "${token}"`);
});

test("pnpm wrangler stays in the folder where it was run", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  expect(pkg.devDependencies.wrangler).toBeTruthy();
  expect(pkg.scripts.wrangler).toBe('cd "$INIT_CWD" && wrangler');
  expect(pkg.pnpm.onlyBuiltDependencies).toEqual(expect.arrayContaining(["esbuild", "workerd"]));
});

test("a missing rate limiter does not call Resend", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("{}", { status: 200 });
  };

  try {
    const settings = env();
    delete settings.SIGNUP_RATE_LIMITER;
    const response = await worker.fetch(post({ email: "reader@example.com", signup_hp: "" }), settings);
    expect(response.status).toBe(500);
    expect(calls).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
