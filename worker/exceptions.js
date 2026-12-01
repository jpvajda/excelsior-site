const captureUrl = "https://us.i.posthog.com/i/v0/e/";

export function reportException(env, ctx, record) {
  const token = env.POSTHOG_PROJECT_TOKEN;
  if (!token || !record || !record.value) return;

  const properties = {
    $exception_level: "error",
    $exception_fingerprint: record.fingerprint,
    $exception_list: [
      {
        type: record.type || "Error",
        value: record.value,
        mechanism: { handled: true, synthetic: false },
      },
    ],
  };
  for (const [key, value] of Object.entries(record.attributes || {})) {
    if (value === undefined || value === null) continue;
    properties[key] = value;
  }

  const pending = fetch(captureUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: token,
      event: "$exception",
      distinct_id: record.service,
      properties,
      timestamp: new Date().toISOString(),
    }),
  }).catch(() => {});

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(pending);
}
