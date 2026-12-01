function hex(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function nanos(ms) {
  return `${Math.round(ms)}000000`;
}

function attributes(values) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => ({
      key,
      value: typeof value === "number" ? { doubleValue: value } : { stringValue: String(value) },
    }));
}

function sessionAttributes() {
  const posthog = window.posthog;
  if (!posthog) return {};
  const distinctId = typeof posthog.get_distinct_id === "function" ? String(posthog.get_distinct_id() || "") : "";
  const sessionId = typeof posthog.get_session_id === "function" ? String(posthog.get_session_id() || "") : "";
  return {
    ...(distinctId && !distinctId.includes("@") ? { posthogDistinctId: distinctId } : {}),
    ...(sessionId ? { sessionId } : {}),
  };
}

function sendSpan(span) {
  const posthog = window.posthog;
  const token = posthog && posthog.config && posthog.config.token;
  const apiHost = (posthog && posthog.config && posthog.config.api_host) || "https://e.excelsior-prt.com";
  if (!token) return;
  const environment = location.hostname === "excelsior-prt.com" ? "production" : "development";
  fetch(`${apiHost.replace(/\/$/, "")}/i/v1/traces`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      resourceSpans: [
        {
          resource: {
            attributes: attributes({
              "service.name": "excelsior-site",
              "deployment.environment": environment,
            }),
          },
          scopeSpans: [
            {
              scope: { name: "excelsior-site" },
              spans: [
                {
                  traceId: span.traceId,
                  spanId: span.spanId,
                  name: span.name,
                  kind: 3,
                  startTimeUnixNano: nanos(span.startMs),
                  endTimeUnixNano: nanos(span.endMs),
                  attributes: attributes({ ...sessionAttributes(), ...span.attributes, status: span.status }),
                  status: { code: span.status === "ok" ? 1 : 2 },
                },
              ],
            },
          ],
        },
      ],
    }),
  }).catch(() => {});
}

export function startTrace(name, attributes = {}) {
  const traceId = hex(16);
  const spanId = hex(8);
  const startMs = Date.now();
  let finished = false;
  return {
    headers: { traceparent: `00-${traceId}-${spanId}-01` },
    finish(status) {
      if (finished) return;
      finished = true;
      sendSpan({ name, traceId, spanId, startMs, endMs: Date.now(), status, attributes });
    },
  };
}
