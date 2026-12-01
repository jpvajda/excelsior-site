const logsUrl = "https://us.i.posthog.com/i/v1/logs";

const severity = {
  info: [9, "INFO"],
  warn: [13, "WARN"],
  error: [17, "ERROR"],
};

function attributeValue(value) {
  if (typeof value === "number") return { doubleValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  return { stringValue: String(value) };
}

function attributes(values) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => ({ key, value: attributeValue(value) }));
}

export function reportLog(env, ctx, record) {
  const token = env.POSTHOG_PROJECT_TOKEN;
  if (!token || !record || !record.body) return;

  const [severityNumber, severityText] = severity[record.level] || severity.info;
  const time = `${Math.round(Date.now())}000000`;
  const pending = fetch(logsUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      resourceLogs: [
        {
          resource: {
            attributes: attributes({
              "service.name": record.service,
              "deployment.environment": "production",
            }),
          },
          scopeLogs: [
            {
              scope: { name: record.service },
              logRecords: [
                {
                  timeUnixNano: time,
                  observedTimeUnixNano: time,
                  severityNumber,
                  severityText,
                  body: { stringValue: record.body },
                  attributes: attributes(record.attributes || {}),
                },
              ],
            },
          ],
        },
      ],
    }),
  }).catch(() => {});

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(pending);
}
