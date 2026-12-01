const tracesUrl = "https://us.i.posthog.com/i/v1/traces";

function nanos(ms) {
  return `${Math.round(ms)}000000`;
}

function attributeValue(value) {
  if (typeof value === "number") return { doubleValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  return { stringValue: String(value) };
}

function attributes(values) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => ({ key, value: attributeValue(value) }));
}

export function hexId(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let hex = "";
  for (const byte of data) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

export function parseTraceparent(value) {
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(String(value || "").trim());
  if (!match) return null;
  return { traceId: match[1].toLowerCase(), spanId: match[2].toLowerCase() };
}

export function beginTrace(request) {
  const parent = parseTraceparent(request.headers.get("traceparent"));
  const distinctId = request.headers.get("X-POSTHOG-DISTINCT-ID") || "";
  return {
    traceId: parent ? parent.traceId : hexId(16),
    spanId: hexId(8),
    parentSpanId: parent ? parent.spanId : "",
    distinctId: distinctId.includes("@") ? "" : distinctId,
    sessionId: request.headers.get("X-POSTHOG-SESSION-ID") || "",
    started: Date.now(),
  };
}

export function reportTrace(env, ctx, service, trace, spans) {
  const token = env.POSTHOG_PROJECT_TOKEN;
  if (!token || !trace || !spans || !spans.length) return;

  const link = {
    ...(trace.distinctId ? { posthogDistinctId: trace.distinctId } : {}),
    ...(trace.sessionId ? { sessionId: trace.sessionId } : {}),
  };
  const pending = fetch(tracesUrl, {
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
              "service.name": service,
              "deployment.environment": "production",
            }),
          },
          scopeSpans: [
            {
              scope: { name: service },
              spans: spans.map((span) => {
                const record = {
                  traceId: trace.traceId,
                  spanId: span.spanId || hexId(8),
                  name: span.name,
                  kind: span.kind === "client" ? 3 : 2,
                  startTimeUnixNano: nanos(span.startMs),
                  endTimeUnixNano: nanos(span.endMs),
                  attributes: attributes({ ...link, ...span.attributes }),
                  status: { code: span.error ? 2 : 1 },
                };
                if (span.parentSpanId) record.parentSpanId = span.parentSpanId;
                return record;
              }),
            },
          ],
        },
      ],
    }),
  }).catch(() => {});

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(pending);
}
