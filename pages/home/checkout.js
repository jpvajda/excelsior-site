import { clearFormStatus, showFormError } from "../../shared/form-error.js";
import { startTrace } from "../../shared/tracing.js";
import { trackPlanCheckout } from "../../shared/tracking.js";

export const checkoutEndpoint = "https://excelsior-checkout.john-vajda.workers.dev";

const failed = "Could not start checkout. Try again.";
const plans = new Set(["session", "pack-6", "pack-12"]);

function recordCheckout(plan, status, durationMs) {
  const metrics = window.posthog && window.posthog.metrics;
  if (!metrics) return;
  const attributes = { plan: plans.has(plan) ? plan : "unknown" };
  metrics.count("checkout.started", 1, { attributes });
  metrics.histogram("checkout.request.duration", durationMs, {
    unit: "ms",
    attributes: { ...attributes, status },
  });
}

export function bindCheckout() {
  for (const form of document.querySelectorAll("[data-plan-buy]")) {
    const status = form.querySelector("[data-checkout-status]");
    const button = form.querySelector("button");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const plan = form.getAttribute("data-plan-buy");
      const data = new FormData(form);
      const checkoutHp = String(data.get("checkout_hp") || "");
      clearFormStatus(status);
      button.disabled = true;

      const started = performance.now();
      const trace = startTrace("checkout", { plan: plans.has(plan) ? plan : "unknown" });
      let outcome = "network";
      let traceStatus = "error";
      let responded = false;
      try {
        const response = await fetch(checkoutEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...trace.headers },
          body: JSON.stringify({ plan, checkout_hp: checkoutHp }),
        });
        responded = true;
        outcome = String(response.status);
        if (!response.ok) {
          showFormError(status, failed, {
            placement: "options",
            reason: "checkout_failed",
            plan,
          });
          return;
        }
        const body = await response.json();
        if (!body.url) {
          outcome = "invalid";
          showFormError(status, failed, {
            placement: "options",
            reason: "checkout_failed",
            plan,
          });
          return;
        }
        traceStatus = "ok";
        trackPlanCheckout(plan);
        if (typeof window.followCheckout === "function") window.followCheckout(body.url);
        else window.location.assign(body.url);
      } catch {
        if (responded) outcome = "invalid";
        showFormError(status, failed, {
          placement: "options",
          reason: "checkout_failed",
          plan,
        });
      } finally {
        trace.finish(traceStatus);
        recordCheckout(plan, outcome, performance.now() - started);
        button.disabled = false;
      }
    });
  }
}
