const metricsUrl = "https://us.i.posthog.com/i/v1/metrics";
const bounds = [0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000];

function nanos(ms) {
  return `${Math.round(ms)}000000`;
}

function attributes(values) {
  return Object.entries(values).map(([key, value]) => ({
    key,
    value: { stringValue: String(value) },
  }));
}

function bucketCounts(value) {
  const counts = Array(bounds.length + 1).fill(0);
  const index = bounds.findIndex((bound) => bound >= value);
  counts[index < 0 ? bounds.length : index] = 1;
  return counts;
}

export function reportSignup(env, ctx, outcome) {
  const token = env.POSTHOG_PROJECT_TOKEN;
  if (!token || !outcome) return;

  const now = Date.now();
  const time = nanos(now);
  const metrics = [
    {
      name: "signup.requests",
      sum: {
        aggregationTemporality: 1,
        isMonotonic: true,
        dataPoints: [
          {
            attributes: attributes({ status: outcome.status }),
            startTimeUnixNano: time,
            timeUnixNano: time,
            asDouble: 1,
          },
        ],
      },
    },
  ];

  if (outcome.resend) {
    metrics.push({
      name: "signup.resend.duration",
      unit: "ms",
      histogram: {
        aggregationTemporality: 1,
        dataPoints: [
          {
            attributes: attributes({ status: outcome.resend.status }),
            startTimeUnixNano: nanos(now - outcome.resend.ms),
            timeUnixNano: time,
            count: 1,
            sum: outcome.resend.ms,
            min: outcome.resend.ms,
            max: outcome.resend.ms,
            bucketCounts: bucketCounts(outcome.resend.ms),
            explicitBounds: bounds,
          },
        ],
      },
    });
  }

  const pending = fetch(metricsUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      resourceMetrics: [
        {
          resource: {
            attributes: attributes({
              "service.name": "excelsior-signup",
              "deployment.environment": "production",
            }),
          },
          scopeMetrics: [
            {
              scope: { name: "excelsior-signup" },
              metrics,
            },
          ],
        },
      ],
    }),
  }).catch(() => {});

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(pending);
}
