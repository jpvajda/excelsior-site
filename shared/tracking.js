const evaluationCallUrl = "https://calendar.app.google/LhusgHxA3a143yUF6";

function blogSlug(pathname) {
  const match = pathname.match(/\/pages\/blog\/([^/]+)\/?$/);
  return match ? match[1] : "";
}

function isEvaluationCall(href) {
  try {
    const url = new URL(href);
    const expected = new URL(evaluationCallUrl);
    return (
      url.origin === expected.origin &&
      url.pathname.replace(/\/$/, "") === expected.pathname
    );
  } catch {
    return false;
  }
}

function isPrtSurvey(href) {
  try {
    return new URL(href).pathname.replace(/\/$/, "") === "/pages/prt-survey";
  } catch {
    return false;
  }
}

export function bindTracking() {
  document.addEventListener("click", (event) => {
    if (!window.posthog) return;

    const booking = event.target.closest("[data-evaluation-call]");
    if (booking) {
      window.posthog.capture("discovery_call_clicked", {
        placement: booking.getAttribute("data-evaluation-call"),
      });
    }

    const story = event.target.closest("[data-my-story]");
    if (story) {
      window.posthog.capture("my_story_clicked", {
        placement: story.getAttribute("data-my-story"),
      });
    }

    const workshops = event.target.closest("[data-workshops]");
    if (workshops) {
      window.posthog.capture("workshops_clicked", {
        placement: workshops.getAttribute("data-workshops"),
      });
    }

    const blog = event.target.closest("[data-blog]");
    if (blog) {
      window.posthog.capture("blog_clicked", {
        placement: blog.getAttribute("data-blog"),
      });
    }

    const listPost = event.target.closest(".blog-list a");
    if (listPost) {
      const slug = blogSlug(listPost.pathname);
      if (slug) {
        window.posthog.capture("blog_clicked", { placement: "list", slug });
      }
    }

    const proseLink = event.target.closest(".blog-prose a");
    if (proseLink) {
      const slug = blogSlug(window.location.pathname);
      if (slug && isEvaluationCall(proseLink.href)) {
        window.posthog.capture("discovery_call_clicked", { placement: "blog", slug });
      }
      if (slug && isPrtSurvey(proseLink.href)) {
        window.posthog.capture("prt_survey_clicked", { placement: "blog", slug });
      }
    }

    const survey = event.target.closest("[data-prt-survey]");
    if (survey) {
      window.posthog.capture("prt_survey_clicked", {
        placement: survey.getAttribute("data-prt-survey"),
      });
    }

    const interest = event.target.closest("[data-workshop-signup]");
    if (interest) {
      window.posthog.capture("workshop_interest_clicked", {
        placement: interest.getAttribute("data-workshop-signup"),
      });
    }

    const dataSection = event.target.closest("[data-data-section]");
    if (dataSection) {
      window.posthog.capture("data_section_clicked", {
        placement: dataSection.getAttribute("data-data-section"),
      });
    }

    const email = event.target.closest("[data-support-email]");
    if (email) {
      window.posthog.capture("support_email_clicked", {
        placement: email.getAttribute("data-support-email"),
      });
    }

    const video = event.target.closest("[data-promo-video]");
    if (video) {
      window.posthog.capture("promo_video_played", {
        placement: video.getAttribute("data-promo-video"),
      });
    }

    const guide = event.target.closest("[data-somatic-guide]");
    if (guide) {
      window.posthog.capture("somatic_guide_clicked", {
        placement: guide.getAttribute("data-somatic-guide"),
      });
    }
  });
}

export function trackNewsletterSignup() {
  if (!window.posthog) return;
  window.posthog.capture("newsletter_signup", { placement: "footer" });
}

export function trackPlanCheckout(plan) {
  if (!window.posthog) return;
  window.posthog.capture("plan_checkout_started", { plan });
}

export function trackPrtSurveyCompleted(band) {
  if (!window.posthog) return;
  if (band !== "strong" && band !== "possible" && band !== "unlikely") return;
  window.posthog.capture("prt_survey_completed", { band });
}

const loggedFormErrors = new Set(["signup_failed", "invalid_email", "checkout_failed"]);

export function trackFormErrorShown({ placement, reason, plan } = {}) {
  if (!window.posthog) return;
  const properties = { placement, reason };
  if (plan) properties.plan = plan;
  window.posthog.capture("form_error_shown", properties);
  if (!loggedFormErrors.has(reason) || typeof window.posthog.captureLog !== "function") return;
  const attributes = { placement, reason };
  if (plan) attributes.plan = plan;
  window.posthog.captureLog({
    body: "form error shown",
    level: "warn",
    attributes,
  });
  captureFormException({ placement, reason, plan });
}

const exceptionReasons = new Set(["signup_failed", "checkout_failed"]);

function captureFormException({ placement, reason, plan }) {
  if (!exceptionReasons.has(reason) || typeof window.posthog.captureException !== "function") return;
  const error = new Error(reason);
  error.name = "FormError";
  const properties = { placement, reason };
  if (plan) properties.plan = plan;
  window.posthog.captureException(error, properties);
}

export function trackPaidPageOpened() {
  if (!window.posthog || typeof window.posthog.captureLog !== "function") return;
  window.posthog.captureLog({
    body: "paid page opened",
    level: "info",
  });
}

export function trackChatOpened() {
  if (!window.posthog) return;
  window.posthog.capture("coaching_agent_opened");
}

export function trackChatMessageSent(turn) {
  if (!window.posthog) return;
  window.posthog.capture("coaching_agent_message_sent", { turn });
}

export function trackChatFeedback(traceId, rating) {
  if (!window.posthog) return;
  if (rating !== "up" && rating !== "down") return;
  window.posthog.capture("coaching_agent_feedback", {
    $ai_trace_id: traceId,
    rating,
  });
  if (typeof window.posthog.captureTraceFeedback === "function") {
    window.posthog.captureTraceFeedback(traceId, rating);
  }
}

export function trackFormErrorDismissed({ placement, reason, plan } = {}) {
  if (!window.posthog) return;
  const properties = { placement, reason };
  if (plan) properties.plan = plan;
  window.posthog.capture("form_error_dismissed", properties);
}
