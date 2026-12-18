import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync, inflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { newsletterEndpoint } from "../shared/newsletter.js";
import { chatEndpoint } from "../shared/chat.js";
import { checkoutEndpoint } from "../pages/home/checkout.js";
import { workshopInterestForm } from "../pages/workshops/workshops.js";
import { QUESTIONS, resultForYesCount } from "../pages/prt-survey/score.js";
import { posts } from "../pages/blog/posts-data.js";

const sectionHeadings = [
  "Excelsior",
  "Understanding Chronic Pain",
  "Options",
  "The Process",
  "Who it is for",
  "About",
  "Data",
  "Common Questions",
  "Evaluation Call",
];

const navLinks = [
  ["Options", "#options"],
  ["The Process", "#process"],
];

const evaluationCall =
  "https://calendar.app.google/LhusgHxA3a143yUF6";
const somaticGuidePath = "files/5-minute-somatic-tracking-reset.pdf";

function somaticGuideText() {
  const bytes = readFileSync(somaticGuidePath);
  const parts = [bytes.toString("latin1")];
  let offset = 0;
  while (offset < bytes.length) {
    const start = bytes.indexOf("stream", offset);
    if (start < 0) break;
    let dataStart = start + "stream".length;
    if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) dataStart += 2;
    else if (bytes[dataStart] === 0x0a) dataStart += 1;
    const end = bytes.indexOf("endstream", dataStart);
    if (end < 0) break;
    let dataEnd = end;
    if (dataEnd > dataStart && bytes[dataEnd - 1] === 0x0a) dataEnd -= 1;
    if (dataEnd > dataStart && bytes[dataEnd - 1] === 0x0d) dataEnd -= 1;
    try {
      parts.push(inflateSync(bytes.subarray(dataStart, dataEnd)).toString("latin1"));
    } catch {
      // Not a flate stream.
    }
    offset = end + "endstream".length;
  }
  return parts.join("\n");
}

const somaticGuide = `https://excelsior-prt.com/${somaticGuidePath}`;
const somaticGuideName = "Get your Free 5 min Somatic Tracking Reset Guide";
const surveyCtaName = "Take the Survey: Is Pain Reprocessing Therapy Right for Me?";

async function openPage(page) {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Excelsior");
  await page.waitForFunction(() =>
    [...document.images].every((img) => img.complete),
  );
}

function seriousViolations(results) {
  return results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
}

function formatViolations(violations) {
  return violations
    .map((violation) => {
      const targets = violation.nodes
        .map((node) => node.target.join(" "))
        .join(", ");
      return `${violation.id} (${violation.impact}): ${violation.help} [${targets}]`;
    })
    .join("\n");
}

test("search engines get the live domain and a description", async ({ page }) => {
  const description =
    "Pain Reprocessing Therapy & Somatic Coaching for chronic pain. Based in Boulder, Colorado. Coaching by video anywhere. Book a free 30 minute evaluation call with Excelsior LLC.";

  await openPage(page);

  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    description,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://excelsior-prt.com/",
  );

  const business = await page
    .locator('script[type="application/ld+json"]')
    .textContent();
  const service = JSON.parse(business)["@graph"].find(
    (node) => node["@type"] === "ProfessionalService",
  );
  expect(service.name).toBe("Excelsior LLC");

  const robots = await page.request.get("/robots.txt");
  expect(robots.ok()).toBeTruthy();
  expect(await robots.text()).toContain(
    "Sitemap: https://excelsior-prt.com/sitemap.xml",
  );

  const sitemap = await page.request.get("/sitemap.xml");
  expect(sitemap.ok()).toBeTruthy();
  const sitemapText = await sitemap.text();
  expect(sitemapText).toContain("https://excelsior-prt.com/");
  expect(sitemapText).toContain("https://excelsior-prt.com/pages/my-story/");
  expect(sitemapText).toContain("https://excelsior-prt.com/pages/blog/");
  expect(sitemapText).toContain(
    "https://excelsior-prt.com/pages/blog/excelsior-llc-mission/",
  );
});

test("somatic guide books an evaluation call", () => {
  const text = somaticGuideText().replace(/\\([0-7]{1,3})/g, (_, octal) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
  expect(text).toContain("Book a free 30-minute evaluation call");
  expect(text).toContain(evaluationCall);
  expect(text.toLowerCase()).not.toContain("discovery");
  expect(text).not.toContain("scheduler.zoom.us");
});

test("agents can read the offer without running scripts", async ({ page }) => {
  await openPage(page);

  const home = await (await page.request.get("/")).text();
  expect(home).toContain("Boulder, Colorado");
  expect(home).toContain(evaluationCall);
  expect(home).toContain("Pain Reprocessing Therapy");
  expect(home).not.toContain("Pain Reprocessing Coaching Training");

  const graph = JSON.parse(
    home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1],
  );
  const service = graph["@graph"].find((node) => node["@type"] === "ProfessionalService");
  expect(JSON.stringify(service.areaServed)).toContain("Boulder");
  expect(JSON.stringify(service.potentialAction)).toContain(evaluationCall);
  expect(service.subjectOf.url).toBe(somaticGuide);
  expect(service.subjectOf.name).toBe("Free 5 min Somatic Tracking Reset Guide");
  expect(home).toContain(somaticGuideName);
  const person = graph["@graph"].find((node) => node["@type"] === "Person");
  expect(person.sameAs).toBe("https://www.linkedin.com/in/johnpvajda/");
  expect(person.hasCredential).toBeUndefined();

  const structured = graph["@graph"]
    .find((node) => node["@type"] === "FAQPage")
    .mainEntity.map((question) => ({
      q: question.name,
      a: question.acceptedAnswer.text,
    }));
  const visible = await page.locator("#questions .caption").evaluateAll((nodes) =>
    nodes.map((node) => ({
      q: node.querySelector("h3").textContent.trim(),
      a: node.querySelector("p").textContent.replace(/\s+/g, " ").trim(),
    })),
  );
  expect(structured).toEqual(visible);
  expect(visible).toContainEqual({
    q: "What If I have a question?",
    a: "Just email hello@excelsior-prt.com and I'll get back to you!",
  });

  const story = await (await page.request.get("/pages/my-story/")).text();
  const article = JSON.parse(
    story.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1],
  );
  expect(article["@type"]).toBe("Article");
  expect(article.author.name).toBe("John Vajda");
  expect(article.author.sameAs).toBe("https://www.linkedin.com/in/johnpvajda/");
  expect(article.author.hasCredential).toBeUndefined();
  expect(story).toContain("Boulder, Colorado");
  expect(story).toContain(evaluationCall);

  const llms = await page.request.get("/llms.txt");
  expect(llms.ok()).toBeTruthy();
  const llmsText = await llms.text();
  expect(llmsText.startsWith("# Excelsior LLC")).toBe(true);
  expect(llmsText).toContain("Boulder, Colorado");
  expect(llmsText).toContain(somaticGuide);

  const links = [...llmsText.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map((match) => match[1]);
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    if (link.startsWith("https://excelsior-prt.com")) {
      const path = new URL(link).pathname;
      expect((await page.request.get(path)).ok(), path).toBeTruthy();
    } else {
      expect(link).toBe(evaluationCall);
    }
  }

  const full = await page.request.get("/llms-full.txt");
  expect(full.ok()).toBeTruthy();
  const fullText = await full.text();
  expect(fullText).not.toContain("Pain Reprocessing Coaching Training");
  expect(fullText).toContain("https://www.linkedin.com/in/johnpvajda/");
  expect(fullText).toContain(somaticGuide);

  const robots = await (await page.request.get("/robots.txt")).text();
  expect(robots).not.toMatch(/Disallow:\s*\//);
  expect(robots).toContain("Sitemap: https://excelsior-prt.com/sitemap.xml");

  expect(existsSync("llms.txt")).toBe(true);
  expect(existsSync("llms-full.txt")).toBe(true);
});

test("llms-full.txt lists every question and price shown on the page", async ({ page }) => {
  await openPage(page);
  const fullText = await (await page.request.get("/llms-full.txt")).text();

  const questions = await page
    .locator("#questions .caption h3")
    .evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
  expect(questions.length).toBeGreaterThan(0);
  for (const question of questions) {
    expect(fullText, `llms-full.txt is missing the question "${question}"`).toContain(question);
  }

  const prices = await page
    .locator("#options .options-price")
    .evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
  expect(prices).toHaveLength(4);
  for (const price of prices) {
    const short = `${price.replace(/\.00$/, "")}.`;
    expect(fullText, `llms-full.txt is missing the price ${price}`).toContain(short);
  }
});

async function watchEvaluationClicks(page) {
  await page.evaluate(() => {
    window.__evaluationEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "discovery_call_clicked") {
        window.__evaluationEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
}

test("analytics snippet sends visits through the reverse proxy", async ({ page }) => {
  const htmlFiles = [
    "index.html",
    "404.html",
    ...pages
      .filter((entry) => entry.name !== "home")
      .map((entry) => `pages/${entry.name}/index.html`),
  ];
  for (const file of htmlFiles) {
    const html = readFileSync(file, "utf8");
    const tags = html.match(/<script\b[^>]*\bsrc="[^"]*posthog\.js"[^>]*>/g) || [];
    expect(tags, file).toHaveLength(1);
    expect(tags[0], file).not.toMatch(/\s(?:defer|async|type="module")\b/);
    expect(html, file).not.toMatch(/posthog\.init/);
  }

  const hit = page.waitForRequest((request) =>
    request.url().includes("e.excelsior-prt.com"),
  );
  await page.goto("/");
  expect((await hit).url()).toContain("e.excelsior-prt.com");
});

test("the visit snippet enables PostHog logs for this site", async ({ page }) => {
  const snippet = readFileSync("shared/posthog.js", "utf8");
  expect(snippet).toContain("serviceName: 'excelsior-site'");
  expect(snippet).toContain("capture_unhandled_errors: true");
  expect(snippet).toContain("capture_unhandled_rejections: true");
  expect(snippet).toContain("capture_console_errors: false");
  expect(snippet).not.toContain("captureConsoleLogs");
  expect(snippet).toContain("excelsior-signup.john-vajda.workers.dev");
  expect(snippet).toContain("excelsior-checkout.john-vajda.workers.dev");

  await page.goto("/");
  await page.waitForFunction(
    () => window.posthog && window.posthog.logger && typeof window.posthog.logger.info === "function",
  );
});

test("booking links record which spot was clicked", async ({ page }) => {
  await openPage(page);
  await watchEvaluationClicks(page);

  await expect(page.locator("[data-evaluation-call='options']")).toHaveCount(0);

  const spots = [
    ["header", "https://calendar.app.google/LhusgHxA3a143yUF6"],
    ["contact", "https://calendar.app.google/LhusgHxA3a143yUF6"],
  ];

  for (const [placement, href] of spots) {
    const link = page.locator(`[data-evaluation-call="${placement}"]`);
    await expect(link).toHaveAttribute("href", href);
    await link.dispatchEvent("click", { bubbles: true });
  }

  await expect
    .poll(() => page.evaluate(() => window.__evaluationEvents))
    .toEqual([
      { name: "discovery_call_clicked", placement: "header" },
      { name: "discovery_call_clicked", placement: "contact" },
    ]);
});

test("somatic tracking guide opens under the process steps", async ({ page }) => {
  await openPage(page);

  const guide = page.getByRole("link", { name: somaticGuideName });
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAttribute("href", somaticGuidePath);
  await expect(guide).toHaveAttribute("target", "_blank");
  await expect(guide).toHaveAttribute("rel", /noopener/);
  await expect(guide).toHaveCSS("background-color", "rgb(208, 18, 26)");
  await expect(guide).toHaveCSS("font-family", /Bangers/);

  const place = await page.evaluate(() => {
    const payoff = document.querySelector("#process .step-payoff").getBoundingClientRect();
    const link = document.querySelector("[data-somatic-guide='process']").getBoundingClientRect();
    const steps = document.querySelector("#process .steps").getBoundingClientRect();
    const fourth = document.querySelectorAll("#process .step")[3].getBoundingClientRect();
    return {
      belowPayoff: link.top >= payoff.bottom - 1,
      belowFourth: link.top >= fourth.bottom - 1,
      centered: Math.abs(
        link.left + link.width / 2 - (steps.left + steps.width / 2),
      ),
      narrower: link.width < steps.width - 8,
    };
  });
  expect(place.belowPayoff).toBe(true);
  expect(place.belowFourth).toBe(true);
  expect(place.centered).toBeLessThan(2);
  expect(place.narrower).toBe(true);

  await page.evaluate(() => {
    window.__guideEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "somatic_guide_clicked") {
        window.__guideEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await guide.dispatchEvent("click", { bubbles: true });
  await expect
    .poll(() => page.evaluate(() => window.__guideEvents))
    .toEqual([{ name: "somatic_guide_clicked", placement: "process" }]);
});

test("promo video stays a poster until play", async ({ page }) => {
  const vimeo = [];
  page.on("request", (request) => {
    if (request.url().includes("vimeo.com")) vimeo.push(request.url());
  });

  await openPage(page);

  const play = page.getByRole("button", {
    name: "Play the pain and fear cycle video",
  });
  await expect(play).toBeVisible();
  await expect(page.locator("#understanding .promo-video img")).toHaveAttribute(
    "src",
    "images/ig-promo-pain-fear-cycle.png",
  );
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(vimeo).toEqual([]);

  await page.evaluate(() => {
    window.__videoEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "promo_video_played") {
        window.__videoEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });

  await play.click();

  const frame = page.locator("#understanding iframe");
  await expect(frame).toHaveAttribute(
    "src",
    /player\.vimeo\.com\/video\/1235991016/,
  );
  await expect(frame).toHaveAttribute("title", "The pain and fear cycle");
  await expect
    .poll(() => page.evaluate(() => window.__videoEvents))
    .toEqual([{ name: "promo_video_played", placement: "understanding" }]);
});

test("page sections stay in order with one heading", async ({ page }) => {
  await openPage(page);

  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator(".offer-line")).toHaveText(
    "Pain Reprocessing Therapy & Somatic Coaching",
  );

  const landmarks = await page.evaluate(() =>
    [...document.querySelectorAll("header, main, footer")].map(
      (element) => element.tagName,
    ),
  );
  expect(landmarks).toEqual(["HEADER", "MAIN", "FOOTER"]);

  const headings = await page.locator("main h1, main h2").allTextContents();
  expect(headings.map((heading) => heading.trim())).toEqual(sectionHeadings);
});

async function watchStoryClicks(page) {
  await page.evaluate(() => {
    window.__storyEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "my_story_clicked") {
        window.__storyEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
}

async function clickWithoutLeaving(locator) {
  await locator.evaluate((element) => {
    element.addEventListener("click", (event) => event.preventDefault());
  });
  await locator.dispatchEvent("click", { bubbles: true });
}

test("navigation and booking link are present", async ({ page }) => {
  await openPage(page);

  const nav = page.getByRole("navigation", { name: "Site" });
  for (const [name, href] of navLinks) {
    await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href,
    );
    await expect(page.locator(href)).toBeAttached();
  }

  const story = nav.getByRole("link", { name: "My Story", exact: true });
  await expect(story).toHaveAttribute("href", "/pages/my-story/");
  await expect(story).not.toHaveAttribute("aria-current", "page");

  const workshops = nav.getByRole("link", { name: "Workshops", exact: true });
  await expect(workshops).toHaveAttribute("href", "/pages/workshops/");
  await expect(workshops).not.toHaveAttribute("aria-current", "page");

  const blog = nav.getByRole("link", { name: "Blog", exact: true });
  await expect(blog).toHaveAttribute("href", "/pages/blog/");
  await expect(blog).not.toHaveAttribute("aria-current", "page");

  await expect(nav.getByRole("link", { name: "PRT Survey", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Fit Check", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "About", exact: true })).toHaveCount(0);

  await expect(page.locator("#contact .email-line")).toHaveText(
    "Start with a free 30-minute evaluation call. We'll talk through your current experience with pain. I'll answer your questions, and we'll decide together whether coaching is a good fit and where to start.",
  );

  const book = page.locator("#contact").getByRole("link", { name: "Book a call" });
  await expect(book).toBeVisible();
  await expect(book).toHaveAttribute("href", evaluationCall);
  await expect(book).toHaveAttribute("target", "_blank");
  await expect(book).toHaveAttribute("rel", /noopener/);

  const headerBook = page
    .getByRole("navigation", { name: "Site" })
    .getByRole("link", { name: "Free Evaluation Call" });
  await expect(headerBook).toBeVisible();
  await expect(headerBook).toHaveAttribute("href", evaluationCall);
  await expect(headerBook).toHaveAttribute("target", "_blank");
  await expect(headerBook).toHaveAttribute("rel", /noopener/);
});

test("promo banner sits above the header and links to the Data section", async ({
  page,
}) => {
  await openPage(page);

  const banner = page.locator(".promo-banner");
  const link = banner.getByRole("link", { name: "See the Data" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(
    "66% of people were pain-free or nearly pain-free after trying PRT.",
  );
  await expect(link).toHaveAttribute("href", "#data");
  await expect(page.locator("#data")).toBeAttached();

  const stack = await page.evaluate(() => {
    const bannerBox = document.querySelector(".promo-banner").getBoundingClientRect();
    const headerBox = document.querySelector(".site-header").getBoundingClientRect();
    const bannerStyle = getComputedStyle(document.querySelector(".promo-banner"));
    return {
      bannerBottom: bannerBox.bottom,
      headerTop: headerBox.top,
      background: bannerStyle.backgroundColor,
      color: bannerStyle.color,
    };
  });
  expect(stack.bannerBottom).toBeLessThanOrEqual(stack.headerTop + 1);
  expect(stack.background).toBe("rgb(20, 20, 20)");
  expect(stack.color).toBe("rgb(245, 196, 0)");

  await page.evaluate(() => {
    window.__studyEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "data_section_clicked") {
        window.__studyEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await link.dispatchEvent("click", { bubbles: true });
  await expect
    .poll(() => page.evaluate(() => window.__studyEvents))
    .toEqual([{ name: "data_section_clicked", placement: "banner" }]);
});

test("support email opens a mail message", async ({ page }) => {
  await openPage(page);

  const link = page.locator("#questions a[href='mailto:hello@excelsior-prt.com']");
  await expect(link).toHaveText("hello@excelsior-prt.com");
  await expect(link).toHaveCSS("color", "rgb(208, 18, 26)");

  await page.evaluate(() => {
    window.__emailEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "support_email_clicked") {
        window.__emailEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await clickWithoutLeaving(link);

  await expect
    .poll(() => page.evaluate(() => window.__emailEvents))
    .toEqual([{ name: "support_email_clicked", placement: "questions" }]);
});

test("about section links to my story", async ({ page }) => {
  await openPage(page);
  await watchStoryClicks(page);

  const about = page.locator("#about");
  await expect(about).toContainText("Read my story for more information.");
  const link = about.getByRole("link", { name: "my story" });
  await expect(link).toHaveAttribute("href", "/pages/my-story/");
  await expect(link).not.toHaveAttribute("target", "_blank");
  await expect(about.getByRole("link", { name: "LinkedIn" })).toHaveCount(0);

  await clickWithoutLeaving(link);

  await expect
    .poll(() => page.evaluate(() => window.__storyEvents))
    .toEqual([{ name: "my_story_clicked", placement: "about" }]);
});

test("my story link records a header click", async ({ page }) => {
  await openPage(page);
  await watchStoryClicks(page);

  await clickWithoutLeaving(page.locator("[data-my-story='header']"));

  await expect
    .poll(() => page.evaluate(() => window.__storyEvents))
    .toEqual([{ name: "my_story_clicked", placement: "header" }]);
});

test("workshops link records a header click", async ({ page }) => {
  await openPage(page);
  await page.evaluate(() => {
    window.__workshopEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "workshops_clicked") {
        window.__workshopEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });

  await clickWithoutLeaving(page.locator("[data-workshops='header']"));

  await expect
    .poll(() => page.evaluate(() => window.__workshopEvents))
    .toEqual([{ name: "workshops_clicked", placement: "header" }]);
});

test("blog link records a header click", async ({ page }) => {
  await openPage(page);
  await page.evaluate(() => {
    window.__blogEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "blog_clicked") {
        window.__blogEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });

  await clickWithoutLeaving(page.locator("[data-blog='header']"));

  await expect
    .poll(() => page.evaluate(() => window.__blogEvents))
    .toEqual([{ name: "blog_clicked", placement: "header" }]);
});

test("blog list click records the post slug", async ({ page }) => {
  const newest = posts[0];
  await page.goto("/pages/blog/");
  await expect(page.locator("h1")).toHaveText("Blog");
  await page.evaluate(() => {
    window.__blogEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "blog_clicked") {
        window.__blogEvents.push({
          name,
          placement: properties.placement,
          slug: properties.slug,
        });
      }
      return capture(name, properties);
    };
  });

  await clickWithoutLeaving(page.locator(".blog-list a").first());

  await expect
    .poll(() => page.evaluate(() => window.__blogEvents))
    .toEqual([{ name: "blog_clicked", placement: "list", slug: newest.slug }]);
});

test("blog post call to action clicks record the post slug", async ({ page }) => {
  await page.goto("/pages/blog/fear-and-chronic-pain/");
  await expect(page.locator("h1")).toHaveText("How Fear Can Keep Chronic Pain Going");
  await page.evaluate(() => {
    window.__blogCtaEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "discovery_call_clicked" || name === "prt_survey_clicked") {
        window.__blogCtaEvents.push({
          name,
          placement: properties.placement,
          slug: properties.slug,
        });
      }
      return capture(name, properties);
    };
  });

  const prose = page.locator(".blog-prose");
  await clickWithoutLeaving(
    prose.getByRole("link", { name: "Book a free 30 minute evaluation call" }),
  );
  await clickWithoutLeaving(prose.getByRole("link", { name: "PRT survey" }));

  await expect
    .poll(() => page.evaluate(() => window.__blogCtaEvents))
    .toEqual([
      {
        name: "discovery_call_clicked",
        placement: "blog",
        slug: "fear-and-chronic-pain",
      },
      {
        name: "prt_survey_clicked",
        placement: "blog",
        slug: "fear-and-chronic-pain",
      },
    ]);
});

test("each option has a plan mark in the corner", async ({ page }) => {
  await openPage(page);

  const marks = page.locator("#options .plan-mark");
  await expect(marks).toHaveText([
    "Starter",
    "Pay-as-you-go",
    "6 Pack",
    "12 Pack",
  ]);

  const placed = await page.evaluate(() => {
    const step = getComputedStyle(document.querySelector(".step"), "::before");
    return [...document.querySelectorAll("#options .plan-mark")].map((mark) => {
      const box = mark.getBoundingClientRect();
      const card = mark.closest("article").getBoundingClientRect();
      const title = mark.closest("article").querySelector("b").getBoundingClientRect();
      const style = getComputedStyle(mark);
      return {
        background: style.backgroundColor,
        stepBackground: step.backgroundColor,
        font: style.fontFamily,
        stepFont: step.fontFamily,
        border: style.borderTopWidth,
        stepBorder: step.borderTopWidth,
        color: style.color,
        stepColor: step.color,
        leftGap: Math.round(box.left - card.left),
        topGap: Math.round(box.top - card.top),
        insideCard: box.right <= card.right + 1,
        aboveTitle: box.bottom <= title.top + 1,
      };
    });
  });

  for (const mark of placed) {
    expect(mark.background).toBe(mark.stepBackground);
    expect(mark.font).toBe(mark.stepFont);
    expect(mark.border).toBe(mark.stepBorder);
    expect(mark.color).toBe(mark.stepColor);
    expect(mark.leftGap).toBeGreaterThan(0);
    expect(mark.leftGap).toBeLessThan(24);
    expect(mark.topGap).toBeGreaterThan(0);
    expect(mark.topGap).toBeLessThan(24);
    expect(mark.insideCard).toBe(true);
    expect(mark.aboveTitle).toBe(true);
  }
});

test("the single session is pay as you go", async ({ page }) => {
  await openPage(page);

  const option = page.locator("#options article").nth(1);
  await expect(option).toContainText("One 60-minute session as you need it");
  await expect(option).toContainText("Buy a 60-minute session whenever you need one.");
  await expect(option).toContainText("Flexibility to schedule sessions as you go.");
  await expect(option).toContainText("$125.00");
  await expect(option).not.toContainText("one per person");
});

test("the introduction call spans the options row", async ({ page }) => {
  await openPage(page);

  const intro = page.locator("#options .caption-intro");
  await expect(intro).toContainText("Starter");
  await expect(intro).toContainText("First 60-minute session");
  await expect(intro).toContainText("One-time first session, limited to one per person.");
  await expect(intro).toContainText("Provides time to get a feel for the process.");
  await expect(intro).toContainText("$85.00");
  await expect(page.locator("#options article").nth(2)).toContainText("$650.00");
  await expect(page.locator("#options article").nth(3)).toContainText("$1,200.00");

  const paint = await intro.evaluate((box) => {
    const style = getComputedStyle(box);
    const page = getComputedStyle(document.body);
    return {
      color: style.backgroundColor,
      pageColor: page.backgroundColor,
      dots: style.backgroundImage,
      pageDots: page.backgroundImage,
      size: style.backgroundSize,
      pageSize: page.backgroundSize,
    };
  });
  expect(paint.color).toBe(paint.pageColor);
  expect(paint.dots).toBe(paint.pageDots);
  expect(paint.size).toBe(paint.pageSize);

  const span = await page.evaluate(() => {
    const introBox = document.querySelector("#options .caption-intro").getBoundingClientRect();
    const row = document.querySelector("#options .caption-row").getBoundingClientRect();
    const session = document.querySelectorAll("#options article")[1].getBoundingClientRect();
    return {
      introLeft: Math.round(introBox.left),
      rowLeft: Math.round(row.left),
      introRight: Math.round(introBox.right),
      rowRight: Math.round(row.right),
      introBottom: Math.round(introBox.bottom),
      sessionTop: Math.round(session.top),
    };
  });
  expect(span.introLeft).toBe(span.rowLeft);
  expect(span.introRight).toBe(span.rowRight);
  expect(span.introBottom).toBeLessThan(span.sessionTop);
});

test("option prices share one line", async ({ page }) => {
  await openPage(page);
  const tops = await page
    .locator("#options article:not(.caption-intro) .options-price")
    .evaluateAll((prices) =>
      prices.map((price) => Math.round(price.getBoundingClientRect().top)),
    );
  expect(new Set(tops).size).toBe(1);
});

test("images load and the copyright line is present", async ({ page }) => {
  await openPage(page);

  const broken = await page.evaluate(() =>
    [...document.images]
      .filter((img) => img.naturalWidth === 0)
      .map((img) => img.getAttribute("src")),
  );
  expect(broken).toEqual([]);

  const sources = await page.evaluate(() =>
    [...document.images].map((img) => img.getAttribute("src")),
  );
  expect(sources.length).toBeGreaterThan(0);
  const tracked = new Set(
    execSync("git ls-files", { encoding: "utf8" }).trim().split("\n"),
  );
  const missing = sources.filter((src) => !tracked.has(src));
  expect(missing, "image src must match the committed filename, including case").toEqual([]);
  for (const src of sources) {
    expect(src).not.toMatch(/^https?:\/\//);
    const response = await page.request.get(src);
    expect(response.ok(), src).toBeTruthy();
  }

  await expect(page.locator("footer")).toContainText(
    "© 2026 Excelsior LLC. All rights reserved.",
  );
});

test("keyboard focus is visible", async ({ page }) => {
  await openPage(page);
  await page.keyboard.press("Tab");

  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return {
      style: style.outlineStyle,
      width: Number.parseFloat(style.outlineWidth),
    };
  });

  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThanOrEqual(3);
});

test("both pages show the newsletter form", async ({ page }) => {
  await openPage(page);
  await expect(page.locator("[data-newsletter]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up" })).toBeVisible();

  await page.goto("/pages/my-story/");
  await expect(page.locator("h1")).toHaveText("My Story");
  await expect(page.locator("[data-newsletter]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up" })).toBeVisible();
});

test("a valid newsletter email is sent and recorded", async ({ page }) => {
  await page.route(newsletterEndpoint, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    }),
  );
  await openPage(page);
  await page.evaluate(() => {
    window.__newsletterEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "newsletter_signup") {
        window.__newsletterEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });

  const form = page.locator("[data-newsletter]");
  await form.getByLabel("Email").fill("reader@example.com");
  const posted = page.waitForRequest(newsletterEndpoint);
  await form.getByRole("button", { name: "Sign up" }).click();
  const request = await posted;
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({
    email: "reader@example.com",
    signup_hp: "",
  });
  expect(request.headers()["traceparent"]).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  await expect(form.locator("[data-newsletter-status]")).toHaveText("You're signed up.");
  await expect
    .poll(() => page.evaluate(() => window.__newsletterEvents))
    .toEqual([{ name: "newsletter_signup", placement: "footer" }]);
});

test("the newsletter error goes away when the email is cleared", async ({ page }) => {
  await page.route(newsletterEndpoint, (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ ok: false }),
    }),
  );
  await openPage(page);
  await page.waitForFunction(() => window.posthog && typeof window.posthog.captureLog === "function");
  await page.evaluate(() => {
    window.__formErrors = [];
    window.__formLogs = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "form_error_shown" || name === "form_error_dismissed") {
        window.__formErrors.push({ name, placement: properties.placement, reason: properties.reason });
      }
      return capture(name, properties);
    };
    const captureLog = window.posthog.captureLog.bind(window.posthog);
    window.posthog.captureLog = (record) => {
      window.__formLogs.push(record);
      return captureLog(record);
    };
    window.__formExceptions = [];
    const captureException = window.posthog.captureException.bind(window.posthog);
    window.posthog.captureException = (error, properties) => {
      window.__formExceptions.push({
        name: error && error.name,
        message: error && error.message,
        placement: properties.placement,
        reason: properties.reason,
      });
      return captureException(error, properties);
    };
  });
  const form = page.locator("[data-newsletter]");
  const email = form.getByLabel("Email");
  await email.fill("reader@example.com");
  await form.getByRole("button", { name: "Sign up" }).click();
  const status = form.locator("[data-newsletter-status]");
  await expect(status).toContainText("Could not sign up. Try again.");
  await expect(status).toHaveClass(/form-error/);
  await expect(status.locator("img")).toHaveAttribute("src", "images/error_icon.png");
  await expect
    .poll(() => page.evaluate(() => window.__formErrors))
    .toEqual([{ name: "form_error_shown", placement: "footer", reason: "signup_failed" }]);
  await status.getByRole("button", { name: "Dismiss error" }).click();
  await expect(status).toBeEmpty();
  await expect
    .poll(() => page.evaluate(() => window.__formErrors))
    .toEqual([
      { name: "form_error_shown", placement: "footer", reason: "signup_failed" },
      { name: "form_error_dismissed", placement: "footer", reason: "signup_failed" },
    ]);
  await expect.poll(() => page.evaluate(() => window.__formLogs)).toEqual([
    {
      body: "form error shown",
      level: "warn",
      attributes: { placement: "footer", reason: "signup_failed" },
    },
  ]);
  await expect.poll(() => page.evaluate(() => window.__formExceptions)).toEqual([
    { name: "FormError", message: "signup_failed", placement: "footer", reason: "signup_failed" },
  ]);
});

test("an invalid newsletter email is not sent", async ({ page }) => {
  let posted = false;
  await page.route(newsletterEndpoint, (route) => {
    posted = true;
    return route.abort();
  });
  await openPage(page);
  await page.waitForFunction(() => window.posthog && typeof window.posthog.captureLog === "function");
  await page.evaluate(() => {
    window.__formErrors = [];
    window.__formLogs = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "form_error_shown") {
        window.__formErrors.push({ name, placement: properties.placement, reason: properties.reason });
      }
      return capture(name, properties);
    };
    const captureLog = window.posthog.captureLog.bind(window.posthog);
    window.posthog.captureLog = (record) => {
      window.__formLogs.push(record);
      return captureLog(record);
    };
    window.__formExceptions = [];
    window.posthog.captureException = () => {
      window.__formExceptions.push("sent");
    };
  });
  const form = page.locator("[data-newsletter]");
  await form.getByLabel("Email").fill("not-an-email");
  await form.getByRole("button", { name: "Sign up" }).click();
  expect(posted).toBe(false);
  const status = form.locator("[data-newsletter-status]");
  await expect(status).toContainText("@");
  await expect(status).toHaveClass(/form-error/);
  await expect(status.locator("img")).toHaveAttribute("src", "images/error_icon.png");
  const look = await status.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      color: style.color,
      font: style.fontFamily,
    };
  });
  expect(look.background).toBe("rgb(255, 255, 255)");
  expect(look.color).toBe("rgb(0, 0, 0)");
  expect(look.font).toMatch(/Bangers/);
  await expect
    .poll(() => page.evaluate(() => window.__formErrors))
    .toEqual([{ name: "form_error_shown", placement: "footer", reason: "invalid_email" }]);
  await expect.poll(() => page.evaluate(() => window.__formLogs)).toEqual([
    {
      body: "form error shown",
      level: "warn",
      attributes: { placement: "footer", reason: "invalid_email" },
    },
  ]);
  await expect.poll(() => page.evaluate(() => window.__formExceptions)).toEqual([]);
});

test.describe("newsletter on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the form fits on the home page and on my story", async ({ page }) => {
    for (const url of ["/", "/pages/my-story/"]) {
      await page.goto(url);
      const form = page.locator("[data-newsletter]");
      await expect(form).toBeVisible();
      await form.scrollIntoViewIfNeeded();
      const box = await form.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });
});

test("a plan buy starts Stripe checkout", async ({ page }) => {
  await page.route(checkoutEndpoint, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test" }),
    }),
  );
  await openPage(page);
  await page.waitForFunction(() => window.posthog && window.posthog.metrics);
  await page.evaluate(() => {
    window.__checkoutEvents = [];
    window.__checkoutMetrics = [];
    window.__assigned = "";
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "plan_checkout_started") {
        window.__checkoutEvents.push({ name, plan: properties.plan });
      }
      return capture(name, properties);
    };
    const metrics = window.posthog.metrics;
    const count = metrics.count.bind(metrics);
    const histogram = metrics.histogram.bind(metrics);
    metrics.count = (name, value, options) => {
      window.__checkoutMetrics.push({
        type: "count",
        name,
        value,
        attributes: options && options.attributes,
      });
      return count(name, value, options);
    };
    metrics.histogram = (name, value, options) => {
      window.__checkoutMetrics.push({
        type: "histogram",
        name,
        value,
        unit: options && options.unit,
        attributes: options && options.attributes,
      });
      return histogram(name, value, options);
    };
    window.location.assign = (url) => {
      window.__assigned = url;
    };
    window.followCheckout = (url) => {
      window.__assigned = url;
    };
  });

  await expect(page.locator("[data-plan-buy]")).toHaveCount(3);
  const pack = page.locator("[data-plan-buy='pack-12']");
  await expect(pack.getByLabel("Email")).toHaveCount(0);
  const posted = page.waitForRequest(checkoutEndpoint);
  await pack.getByRole("button", { name: "Buy" }).click();
  const request = await posted;
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({
    plan: "pack-12",
    checkout_hp: "",
  });
  expect(request.headers()["traceparent"]).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  await expect
    .poll(() => page.evaluate(() => window.__checkoutEvents))
    .toEqual([{ name: "plan_checkout_started", plan: "pack-12" }]);
  await expect
    .poll(() => page.evaluate(() => window.__assigned))
    .toBe("https://checkout.stripe.com/c/pay/cs_test");
  const metrics = await page.evaluate(() => window.__checkoutMetrics);
  expect(metrics.map(({ value, ...metric }) => metric)).toEqual([
    { type: "count", name: "checkout.started", attributes: { plan: "pack-12" } },
    {
      type: "histogram",
      name: "checkout.request.duration",
      unit: "ms",
      attributes: { plan: "pack-12", status: "200" },
    },
  ]);
  expect(metrics[0].value).toBe(1);
  expect(metrics[1].value).toBeGreaterThanOrEqual(0);
});

test("the starter has no buy button and promises a coupon code", async ({ page }) => {
  await openPage(page);

  const intro = page.locator("#options .caption-intro");
  await expect(intro).toContainText("Coupon code will be provided after Evaluation Call.");
  await expect(intro).not.toContainText("One purchase per email address.");
  await expect(intro.getByRole("button")).toHaveCount(0);
  await expect(intro.locator("[data-plan-buy]")).toHaveCount(0);
  await expect(page.locator("#options").getByRole("button", { name: "Buy" })).toHaveCount(3);
});

test("a pay-as-you-go buy does not ask for an email first", async ({ page }) => {
  await page.route(checkoutEndpoint, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test" }),
    }),
  );
  await openPage(page);
  await page.evaluate(() => {
    window.followCheckout = () => {};
  });
  const posted = page.waitForRequest(checkoutEndpoint);
  await page.locator("[data-plan-buy='session']").getByRole("button", { name: "Buy" }).click();
  expect((await posted).postDataJSON()).toEqual({
    plan: "session",
    checkout_hp: "",
  });
});

test("a checkout failure uses the same error box", async ({ page }) => {
  await page.route(checkoutEndpoint, (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ ok: false }),
    }),
  );
  await openPage(page);
  await page.waitForFunction(() => window.posthog && window.posthog.metrics);
  await page.evaluate(() => {
    window.__formErrors = [];
    window.__checkoutMetrics = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "form_error_shown" || name === "form_error_dismissed") {
        window.__formErrors.push({
          name,
          placement: properties.placement,
          reason: properties.reason,
          plan: properties.plan,
        });
      }
      return capture(name, properties);
    };
    window.__formLogs = [];
    const captureLog = window.posthog.captureLog.bind(window.posthog);
    window.posthog.captureLog = (record) => {
      window.__formLogs.push(record);
      return captureLog(record);
    };
    window.__formExceptions = [];
    const captureException = window.posthog.captureException.bind(window.posthog);
    window.posthog.captureException = (error, properties) => {
      window.__formExceptions.push({
        name: error && error.name,
        message: error && error.message,
        placement: properties.placement,
        reason: properties.reason,
        plan: properties.plan,
      });
      return captureException(error, properties);
    };
    const metrics = window.posthog.metrics;
    const count = metrics.count.bind(metrics);
    const histogram = metrics.histogram.bind(metrics);
    metrics.count = (name, value, options) => {
      window.__checkoutMetrics.push({
        type: "count",
        name,
        attributes: options && options.attributes,
      });
      return count(name, value, options);
    };
    metrics.histogram = (name, value, options) => {
      window.__checkoutMetrics.push({
        type: "histogram",
        name,
        unit: options && options.unit,
        attributes: options && options.attributes,
      });
      return histogram(name, value, options);
    };
  });
  const form = page.locator("[data-plan-buy='pack-6']");
  await form.getByRole("button", { name: "Buy" }).click();
  const status = form.locator("[data-checkout-status]");
  await expect(status).toContainText("Could not start checkout. Try again.");
  await expect(status).toHaveClass(/form-error/);
  await expect(status.locator("img")).toHaveAttribute("src", "images/error_icon.png");
  await status.getByRole("button", { name: "Dismiss error" }).click();
  await expect(status).toBeEmpty();
  await expect
    .poll(() => page.evaluate(() => window.__formErrors))
    .toEqual([
      { name: "form_error_shown", placement: "options", reason: "checkout_failed", plan: "pack-6" },
      { name: "form_error_dismissed", placement: "options", reason: "checkout_failed", plan: "pack-6" },
    ]);
  await expect.poll(() => page.evaluate(() => window.__formLogs)).toEqual([
    {
      body: "form error shown",
      level: "warn",
      attributes: { placement: "options", reason: "checkout_failed", plan: "pack-6" },
    },
  ]);
  await expect.poll(() => page.evaluate(() => window.__formExceptions)).toEqual([
    {
      name: "FormError",
      message: "checkout_failed",
      placement: "options",
      reason: "checkout_failed",
      plan: "pack-6",
    },
  ]);
  await expect.poll(() => page.evaluate(() => window.__checkoutMetrics)).toEqual([
    { type: "count", name: "checkout.started", attributes: { plan: "pack-6" } },
    {
      type: "histogram",
      name: "checkout.request.duration",
      unit: "ms",
      attributes: { plan: "pack-6", status: "502" },
    },
  ]);
});

test("the paid page sends the buyer to the scheduler", async ({ page }) => {
  const logged = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().includes("/i/v1/logs"),
  );
  await page.goto("/pages/paid/");
  const raw = Buffer.from((await logged).postDataBuffer());
  const text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  expect(text).toContain("paid page opened");
  expect(text).not.toMatch(/session_id|@/);
  await expect(page.locator("h1")).toHaveText("Payment received");
  await expect(page.locator("main p")).toHaveText(
    "Your payment went through. Book your evaluation call so we can get started.",
  );
  await expect(page.locator("main img")).toHaveCount(0);
  const paidSize = await page.locator("h1").evaluate((element) => getComputedStyle(element).fontSize);
  await page.goto("/no/such/page");
  const missingSize = await page.locator("h1").evaluate((element) => getComputedStyle(element).fontSize);
  expect(paidSize).toBe(missingSize);
  await page.goto("/pages/paid/");
  const call = page.locator("[data-evaluation-call='paid']");
  await expect(call).toHaveAttribute("href", evaluationCall);
  await page.evaluate(() => {
    window.__evaluationEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "discovery_call_clicked") {
        window.__evaluationEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await call.dispatchEvent("click", { bubbles: true });
  await expect
    .poll(() => page.evaluate(() => window.__evaluationEvents))
    .toEqual([{ name: "discovery_call_clicked", placement: "paid" }]);
});

test.describe("checkout on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the starter shows the coupon line without a buy button", async ({ page }) => {
    await openPage(page);
    const intro = page.locator("#options .caption-intro");
    await intro.scrollIntoViewIfNeeded();
    await expect(intro).toContainText("Coupon code will be provided after Evaluation Call.");
    await expect(intro.getByRole("button")).toHaveCount(0);
    const box = await intro.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("the 12 pack form fits", async ({ page }) => {
    await page.route(checkoutEndpoint, (route) =>
      route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ ok: false }),
      }),
    );
    await openPage(page);
    const form = page.locator("[data-plan-buy='pack-12']");
    await form.scrollIntoViewIfNeeded();
    await expect(form.getByRole("button", { name: "Buy" })).toBeVisible();
    await form.getByRole("button", { name: "Buy" }).click();
    const status = form.locator("[data-checkout-status]");
    await expect(status).toBeVisible();
    const box = await status.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test("no serious access issues", async ({ page }) => {
  await openPage(page);
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = seriousViolations(results);
  expect(blocking, formatViolations(blocking)).toEqual([]);
});

test.describe("phone layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("menu opens and closes from the keyboard", async ({ page }) => {
    await openPage(page);

    const menu = page.locator(".menu-toggle");
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#site-nav")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();
    await expect(page.locator("#site-nav")).toBeHidden();
  });

  test("promo banner stays on screen and the page does not scroll sideways", async ({
    page,
  }) => {
    await openPage(page);

    const banner = page.locator(".promo-banner");
    const link = banner.getByRole("link", { name: "See the Data" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "#data");

    const box = await banner.boundingBox();
    expect(box.y).toBeLessThan(80);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);

    const headerTop = await page.locator(".site-header").evaluate((element) =>
      element.getBoundingClientRect().top,
    );
    expect(box.y + box.height).toBeLessThanOrEqual(headerTop + 1);
  });

  test("page does not scroll sideways", async ({ page }) => {
    await openPage(page);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await page.locator(".menu-toggle").focus();
    await page.keyboard.press("Enter");
    const openOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(openOverflow).toBeLessThanOrEqual(1);
  });

  test("somatic tracking guide stays under the payoff on a phone", async ({ page }) => {
    await openPage(page);

    const guide = page.getByRole("link", { name: somaticGuideName });
    await expect(guide).toBeVisible();
    await guide.scrollIntoViewIfNeeded();

    const place = await page.evaluate(() => {
      const payoff = document.querySelector("#process .step-payoff").getBoundingClientRect();
      const link = document.querySelector("[data-somatic-guide='process']").getBoundingClientRect();
      const steps = document.querySelector("#process .steps").getBoundingClientRect();
      return {
        belowPayoff: link.top >= payoff.bottom - 1,
        centered: Math.abs(
          link.left + link.width / 2 - (steps.left + steps.width / 2),
        ),
        inside: link.left >= 0 && link.right <= 391,
      };
    });
    expect(place.belowPayoff).toBe(true);
    expect(place.centered).toBeLessThan(2);
    expect(place.inside).toBe(true);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await page.evaluate(() => {
      window.__guideEvents = [];
      const capture = window.posthog.capture.bind(window.posthog);
      window.posthog.capture = (name, properties) => {
        if (name === "somatic_guide_clicked") {
          window.__guideEvents.push({ name, placement: properties.placement });
        }
        return capture(name, properties);
      };
    });
    await guide.dispatchEvent("click", { bubbles: true });
    await expect
      .poll(() => page.evaluate(() => window.__guideEvents))
      .toEqual([{ name: "somatic_guide_clicked", placement: "process" }]);
  });

  test("the survey button stays under the pain icons", async ({ page }) => {
    await openPage(page);

    const survey = page.getByRole("link", { name: surveyCtaName });
    await expect(survey).toBeVisible();
    await survey.scrollIntoViewIfNeeded();

    const place = await page.evaluate(() => {
      const cards = document.querySelector("#understanding .pain-row").getBoundingClientRect();
      const link = document.querySelector("[data-prt-survey='understanding']").getBoundingClientRect();
      return {
        belowCards: link.top >= cards.bottom - 1,
        centered: Math.abs(link.left + link.width / 2 - (cards.left + cards.width / 2)),
        inside: link.left >= 0 && link.right <= 391,
      };
    });
    expect(place.belowCards).toBe(true);
    expect(place.centered).toBeLessThan(2);
    expect(place.inside).toBe(true);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("booking button in the open menu records a header click", async ({ page }) => {
    await openPage(page);
    await watchEvaluationClicks(page);
    await page.locator(".menu-toggle").focus();
    await page.keyboard.press("Enter");

    const button = page.locator("#site-nav [data-evaluation-call='header']");
    await expect(button).toBeVisible();
    await button.dispatchEvent("click", { bubbles: true });

    await expect
      .poll(() => page.evaluate(() => window.__evaluationEvents))
      .toEqual([{ name: "discovery_call_clicked", placement: "header" }]);
  });

  test("my story link is in the open menu", async ({ page }) => {
    await openPage(page);
    await watchStoryClicks(page);
    await page.locator(".menu-toggle").focus();
    await page.keyboard.press("Enter");

    const link = page.locator("#site-nav").getByRole("link", { name: "My Story" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/pages/my-story/");
    await expect(page.locator("#site-nav").getByRole("link", { name: "Workshops" })).toHaveAttribute(
      "href",
      "/pages/workshops/",
    );
    await clickWithoutLeaving(link);

    await expect
      .poll(() => page.evaluate(() => window.__storyEvents))
      .toEqual([{ name: "my_story_clicked", placement: "header" }]);
  });

  test("the introduction call stays above the other options", async ({ page }) => {
    await openPage(page);

    const intro = page.locator("#options .caption-intro");
    await expect(intro).toBeVisible();
    await expect(intro).toContainText("$85.00");

    const stack = await page.evaluate(() => {
      const introBox = document.querySelector("#options .caption-intro").getBoundingClientRect();
      const row = document.querySelector("#options .caption-row").getBoundingClientRect();
      const session = document.querySelectorAll("#options article")[1].getBoundingClientRect();
      return {
        introLeft: Math.round(introBox.left),
        rowLeft: Math.round(row.left),
        introRight: Math.round(introBox.right),
        rowRight: Math.round(row.right),
        introBottom: Math.round(introBox.bottom),
        sessionTop: Math.round(session.top),
      };
    });
    expect(stack.introLeft).toBe(stack.rowLeft);
    expect(stack.introRight).toBe(stack.rowRight);
    expect(stack.introBottom).toBeLessThan(stack.sessionTop);

    const marks = await page.evaluate(() =>
      [...document.querySelectorAll("#options .plan-mark")].map((mark) => {
        const box = mark.getBoundingClientRect();
        const card = mark.closest("article").getBoundingClientRect();
        return {
          inside:
            box.left >= card.left &&
            box.right <= card.right + 1 &&
            box.top >= card.top,
        };
      }),
    );
    expect(marks).toHaveLength(4);
    expect(marks.every((mark) => mark.inside)).toBe(true);
  });

  test("promo video plays from the poster", async ({ page }) => {
    await openPage(page);

    const play = page.getByRole("button", {
      name: "Play the pain and fear cycle video",
    });
    await expect(play).toBeVisible();
    await play.click();
    await expect(page.locator("#understanding iframe")).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("booking button is centered in the open menu", async ({ page }) => {
    await openPage(page);
    await page.locator(".menu-toggle").focus();
    await page.keyboard.press("Enter");

    const button = page
      .locator("#site-nav")
      .getByRole("link", { name: "Free Evaluation Call" });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("href", evaluationCall);

    const centerDelta = await button.evaluate((element) => {
      const buttonBox = element.getBoundingClientRect();
      const menuBox = element.closest("nav").getBoundingClientRect();
      return Math.abs(
        buttonBox.left + buttonBox.width / 2 - (menuBox.left + menuBox.width / 2),
      );
    });
    expect(centerDelta).toBeLessThanOrEqual(1);
  });

  test("about story link stays on the page", async ({ page }) => {
    await openPage(page);

    const link = page.locator("#about").getByRole("link", { name: "my story" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/pages/my-story/");
    await link.click();
    await expect(page).toHaveURL(/\/pages\/my-story\/$/);
    await expect(page.locator("h1")).toHaveText("My Story");
  });
});

async function openStory(page) {
  await page.goto("/pages/my-story/");
  await expect(page.locator("h1")).toHaveText("My Story");
  await page.waitForFunction(() =>
    [...document.images].every((img) => img.complete),
  );
}

test("my story is its own page", async ({ page }) => {
  await openStory(page);

  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://excelsior-prt.com/pages/my-story/",
  );
  await expect(page.locator(".story-banner img")).toHaveAttribute(
    "src",
    "../../images/excelsior-retro-banner.png",
  );
  await expect(page.locator("#working-in-tech img")).toHaveAttribute(
    "src",
    "../../images/jv_laptop_pain.png",
  );
  await expect(page.locator("#cycling img").nth(0)).toHaveAttribute(
    "src",
    "../../images/jv_cycling_back_pain.png",
  );
  await expect(page.locator("#cycling img").nth(1)).toHaveAttribute(
    "src",
    "../../images/jv_shoulder_lifting_pain.png",
  );
  await expect(page.locator("#the-year img")).toHaveCount(0);
  await expect(page.locator("#excelsior-meaning img")).toHaveAttribute(
    "src",
    "../../images/stan_lee.png",
  );

  const boxes = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return {
      title: box("#story-title"),
      sectionTitle: box("#working-in-tech h2"),
      laptop: box("#working-in-tech img"),
      workingText: box("#working-in-tech .story-copy"),
      shoulder: box("#cycling .story-aside-left img"),
      bike: box("#cycling .story-aside-right img"),
      stan: box("#excelsior-meaning img"),
      meaningText: box("#excelsior-meaning .story-copy"),
    };
  });
  expect(Math.abs(boxes.title.left - boxes.sectionTitle.left)).toBeLessThan(8);
  expect(boxes.laptop.right).toBeLessThanOrEqual(boxes.workingText.left + 1);
  const cycling = await page.evaluate(() => {
    const lines = (selector) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(selector));
      return [...range.getClientRects()];
    };
    const first = lines("#cycling .story-float p");
    const second = lines("#cycling .story-float:last-of-type p");
    const firstWrap = document.querySelector("#cycling .story-float").getBoundingClientRect();
    const secondWrap = document
      .querySelector("#cycling .story-float:last-of-type")
      .getBoundingClientRect();
    return {
      firstLeft: Math.min(...first.map((rect) => rect.left)),
      firstRight: Math.max(...first.map((rect) => rect.right)),
      secondLeft: Math.min(...second.map((rect) => rect.left)),
      secondRight: Math.max(...second.map((rect) => rect.right)),
      firstWrapRight: firstWrap.right,
      secondWrapLeft: secondWrap.left,
    };
  });
  expect(boxes.shoulder.right).toBeLessThanOrEqual(cycling.firstLeft + 4);
  expect(cycling.firstWrapRight - cycling.firstRight).toBeLessThan(80);
  expect(cycling.secondLeft - cycling.secondWrapLeft).toBeLessThan(16);
  expect(boxes.bike.left).toBeGreaterThanOrEqual(cycling.secondRight - 4);
  expect(boxes.bike.top).toBeGreaterThan(boxes.shoulder.top);
  expect(boxes.stan.left).toBeGreaterThanOrEqual(boxes.meaningText.right - 1);

  const headings = await page.locator("main h1, main h2").allTextContents();
  expect(headings.map((heading) => heading.trim())).toEqual([
    "My Story",
    "Working in tech with pain",
    "Cycling through the pain",
    "The year that broke me",
    "What does Excelsior mean?",
    "Be the hero of your own story",
  ]);

  const landmarks = await page.evaluate(() =>
    [...document.querySelectorAll("header, main, footer")].map(
      (element) => element.tagName,
    ),
  );
  expect(landmarks).toEqual(["HEADER", "MAIN", "FOOTER"]);

  const storyBanner = page.locator(".promo-banner");
  await expect(storyBanner.getByRole("link", { name: "See the Data" })).toHaveAttribute(
    "href",
    "../../#data",
  );
  const storyStack = await page.evaluate(() => {
    const bannerBox = document.querySelector(".promo-banner").getBoundingClientRect();
    const headerBox = document.querySelector(".site-header").getBoundingClientRect();
    return bannerBox.bottom <= headerBox.top + 1;
  });
  expect(storyStack).toBe(true);

  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav.getByRole("link", { name: "My Story", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link", { name: "Options", exact: true })).toHaveAttribute(
    "href",
    "../../#options",
  );
  await expect(nav.getByRole("link", { name: "The Process", exact: true })).toHaveAttribute(
    "href",
    "../../#process",
  );
  await expect(nav.getByRole("link", { name: "Workshops", exact: true })).toHaveAttribute(
    "href",
    "/pages/workshops/",
  );
  await expect(nav.getByRole("link", { name: "Blog", exact: true })).toHaveAttribute(
    "href",
    "/pages/blog/",
  );
  await expect(page.locator(".corner-box")).toHaveAttribute("href", "../../");

  const broken = await page.evaluate(() =>
    [...document.images]
      .filter((img) => img.naturalWidth === 0)
      .map((img) => img.getAttribute("src")),
  );
  expect(broken).toEqual([]);

  const storyCall = page.locator("#be-the-hero [data-evaluation-call='story']");
  await expect(storyCall).toBeVisible();
  await expect(storyCall).toHaveClass(/button options-banner/);
  await expect(storyCall).toHaveText("Want to learn more? Book a free evaluation call.");
  await expect(storyCall).toHaveAttribute("href", evaluationCall);
  await expect(storyCall).toHaveAttribute("target", "_blank");
  await expect(storyCall).toHaveAttribute("rel", /noopener/);
  const storyCallIsLast = await storyCall.evaluate(
    (element) => element === element.parentElement.lastElementChild,
  );
  expect(storyCallIsLast).toBe(true);

  await expect(page.locator("footer")).toContainText(
    "© 2026 Excelsior LLC. All rights reserved.",
  );

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = seriousViolations(results);
  expect(blocking, formatViolations(blocking)).toEqual([]);
});

test("my story evaluation call records where it was clicked", async ({ page }) => {
  await openStory(page);
  await watchEvaluationClicks(page);

  const link = page.locator("#be-the-hero [data-evaluation-call='story']");
  await expect(link).toHaveAttribute("href", evaluationCall);
  await link.dispatchEvent("click", { bubbles: true });

  await expect
    .poll(() => page.evaluate(() => window.__evaluationEvents))
    .toEqual([{ name: "discovery_call_clicked", placement: "story" }]);
});

test.describe("my story on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("menu opens and the page does not scroll sideways", async ({ page }) => {
    await openStory(page);

    const storyCall = page.locator("#be-the-hero [data-evaluation-call='story']");
    await expect(storyCall).toBeVisible();
    await storyCall.scrollIntoViewIfNeeded();
    const callBox = await storyCall.boundingBox();
    expect(callBox.width).toBeGreaterThan(0);
    expect(callBox.x).toBeGreaterThanOrEqual(0);
    expect(callBox.x + callBox.width).toBeLessThanOrEqual(390);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const menu = page.locator(".menu-toggle");
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveAttribute("aria-expanded", "true");

    const link = page.locator("#site-nav").getByRole("link", { name: "My Story" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");

    const openOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(openOverflow).toBeLessThanOrEqual(1);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();
  });
});

test("workshops page lists the free introduction and a later slot", async ({ page }) => {
  await page.goto("/pages/workshops/");
  await expect(page.locator("h1")).toHaveText("Workshops");

  await expect(page.locator(".workshop-intro")).toHaveText(
    "Free live workshops on Pain Reprocessing Therapy (PRT) and Somatic Therapy to introduce you to the basics of the practice and to provide a community for connection and healing.",
  );
  const titleMark = page.locator(".workshop-intro img");
  await expect(titleMark).toBeVisible();
  await expect(titleMark).toHaveAttribute("src", "../../images/workshop-lightbulb-icon.png");
  const wrapped = await page.evaluate(() => {
    const image = document.querySelector(".workshop-intro img").getBoundingClientRect();
    const heading = document.querySelector("h1").getBoundingClientRect();
    const text = [...document.querySelector(".workshop-intro").childNodes].find(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
    const range = document.createRange();
    range.selectNodeContents(text);
    const beside = [...range.getClientRects()].some(
      (rect) => rect.left >= image.right - 2 && rect.top < image.bottom && rect.bottom > image.top,
    );
    const introBox = document.querySelector(".workshop-intro").getBoundingClientRect();
    const panelEl = document.querySelector("#workshops");
    const panel = panelEl.getBoundingClientRect();
    const style = getComputedStyle(panelEl);
    const inset = parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
    const reachesEdge = Math.abs(panel.right - inset - introBox.right) < 2;
    const list = document.querySelector(".workshop-list").getBoundingClientRect();
    return image.top >= heading.bottom - 1 && beside && reachesEdge && list.top >= image.bottom - 1;
  });
  expect(wrapped).toBe(true);

  const intro = page.locator("#prt-intro");
  await expect(intro.locator("h2")).toHaveText(
    "W1: Introduction to Pain Reprocessing Therapy and Somatic Therapy",
  );
  await expect(intro).toContainText(
    "This workshop is an introduction to Pain Reprocessing Therapy (PRT) and Somatic Therapy.",
  );
  await expect(intro.locator("li")).toHaveText([
    "Free",
    "60 minutes",
    "Live on Zoom",
    "Date TBD",
    "A short somatic practice to connect with our bodies",
    "Learn about what neuroplastic pain is",
    "Learn the fundamentals of Pain Reprocessing Therapy (PRT) and Somatic Therapy",
    "One volunteer will be coached through a live demo",
    "Q&A",
  ]);

  const signup = intro.getByRole("link", { name: "Get on the list" });
  await expect(signup).toBeVisible();
  await expect(signup).toHaveAttribute("href", workshopInterestForm);
  await expect(signup).toHaveAttribute("target", "_blank");
  await expect(signup).toHaveAttribute("rel", /noopener/);
  const dateChip = intro.locator(".workshop-meta-date");
  await expect(dateChip).toHaveCSS("background-color", "rgb(208, 18, 26)");
  await expect(dateChip).toHaveCSS("color", "rgb(255, 253, 246)");
  await expect(page.locator("#prt-intro-signup")).toHaveCount(0);

  const across = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".workshop-card")];
    const first = cards[0].getBoundingClientRect();
    const second = cards[1].getBoundingClientRect();
    const panel = document.querySelector("#workshops").getBoundingClientRect();
    const style = getComputedStyle(document.querySelector("#workshops"));
    const inset = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
    const zoom = document.querySelector("#prt-intro .workshop-meta li:nth-child(3)").getBoundingClientRect();
    const date = document.querySelector(".workshop-meta-date").getBoundingClientRect();
    const summary = document.querySelector("#prt-intro .workshop-copy").getBoundingClientRect();
    const agenda = document.querySelector("#prt-intro .workshop-agenda").getBoundingClientRect();
    const button = document.querySelector("#prt-intro .button").getBoundingClientRect();
    return (
      Math.abs(first.left - (panel.left + inset)) < 2 &&
      Math.abs(second.left - first.left) < 2 &&
      Math.abs(second.right - first.right) < 2 &&
      second.top >= first.bottom - 1 &&
      Math.abs(date.top - zoom.top) < 2 &&
      agenda.left >= summary.right - 1 &&
      Math.abs(button.left - summary.left) < 2 &&
      Math.abs(button.bottom - summary.bottom) < 2
    );
  });
  expect(across).toBe(true);

  await page.evaluate(() => {
    window.__interestEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "workshop_interest_clicked") {
        window.__interestEvents.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await clickWithoutLeaving(signup);
  await expect
    .poll(() => page.evaluate(() => window.__interestEvents))
    .toEqual([{ name: "workshop_interest_clicked", placement: "prt-intro" }]);

  await expect(page.locator("#coming-soon h2")).toHaveText("Coming soon");
  await expect(page.locator("#coming-soon")).toContainText(
    "Additional workshops will be made available soon!",
  );
  await expect(page.locator("#coming-soon .button")).toHaveCount(0);

  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav.getByRole("link", { name: "Workshops", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = seriousViolations(results);
  expect(blocking, formatViolations(blocking)).toEqual([]);
});

test.describe("workshops on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("cards stack and the menu opens", async ({ page }) => {
    await page.goto("/pages/workshops/");
    await expect(page.locator("h1")).toHaveText("Workshops");

    const wrapped = await page.evaluate(() => {
      const image = document.querySelector(".workshop-intro img").getBoundingClientRect();
      const heading = document.querySelector("h1").getBoundingClientRect();
      const text = [...document.querySelector(".workshop-intro").childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      const range = document.createRange();
      range.selectNodeContents(text);
      const beside = [...range.getClientRects()].some(
        (rect) => rect.left >= image.right - 2 && rect.top < image.bottom && rect.bottom > image.top,
      );
      return image.top >= heading.bottom - 1 && beside;
    });
    expect(wrapped).toBe(true);

    const stacked = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".workshop-card")];
      const first = cards[0].getBoundingClientRect();
      const second = cards[1].getBoundingClientRect();
      return second.top >= first.bottom - 1 && first.left === second.left;
    });
    expect(stacked).toBe(true);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const signup = page.locator("#prt-intro").getByRole("link", { name: "Get on the list" });
    await signup.scrollIntoViewIfNeeded();
    const signupBox = await signup.boundingBox();
    expect(signupBox.width).toBeGreaterThan(0);
    expect(signupBox.x).toBeGreaterThanOrEqual(0);
    expect(signupBox.x + signupBox.width).toBeLessThanOrEqual(390);

    const menu = page.locator(".menu-toggle");
    await menu.focus();
    await page.keyboard.press("Enter");
    const link = page.locator("#site-nav").getByRole("link", { name: "Workshops" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  });
});

test("blog index lists the newest post first", async ({ page }) => {
  const newest = posts[0];
  await page.goto("/pages/blog/");
  await expect(page.locator("h1")).toHaveText("Blog");
  await expect(page.locator(".blog-intro")).toHaveText(
    "A content hub for Pain Reprocessing Therapy & somatic coaching.",
  );

  const post = page.locator(".blog-list a").first();
  await expect(post).toHaveText(newest.title);
  await expect(post).toHaveAttribute("href", `${newest.slug}/`);
  await expect(page.locator(".blog-list time").first()).toHaveAttribute(
    "datetime",
    newest.date,
  );
  await expect(page.locator(".blog-list-summary").first()).toHaveText(newest.summary);

  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav.getByRole("link", { name: "Blog", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await post.click();
  await expect(page).toHaveURL(new RegExp(`/pages/blog/${newest.slug}/$`));
  await expect(page.locator("h1")).toHaveText(newest.title);
});

test("blog post shows the markdown body and marks Blog current", async ({ page }) => {
  await page.goto("/pages/blog/excelsior-llc-mission/");
  await expect(page.locator("h1")).toHaveText("Excelsior LLC's Mission");
  await expect(page.locator(".blog-meta time")).toHaveAttribute("datetime", "2026-11-21");
  await expect(page.locator(".blog-prose")).toContainText(
    'Excelsior means "ever upward."',
  );
  await expect(page.locator(".blog-prose")).toContainText("Coaching is not medical care");
  await expect(page.locator(".blog-prose h2").first()).toHaveText("Where to start");
  await expect(page.locator(".blog-back a")).toHaveAttribute("href", "../");

  const fillsPanel = await page.evaluate(() => {
    const inner = document.querySelector(".blog-post-inner").getBoundingClientRect();
    const prose = document.querySelector(".blog-prose p").getBoundingClientRect();
    const rule = document.querySelector(".blog-prose h2").getBoundingClientRect();
    const style = getComputedStyle(document.querySelector(".blog-post-inner"));
    const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return (
      Math.abs(prose.width - (inner.width - pad)) < 2 &&
      Math.abs(rule.width - (inner.width - pad)) < 2
    );
  });
  expect(fillsPanel).toBe(true);

  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav.getByRole("link", { name: "Blog", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator(".corner-box")).toHaveAttribute("href", "../../../");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
    "href",
    "../../../images/favicon.png",
  );
  await expect(page.locator(".promo-banner a")).toHaveAttribute("href", "../../../#data");

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = seriousViolations(results);
  expect(blocking, formatViolations(blocking)).toEqual([]);
});

test.describe("blog on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("list stacks without horizontal scroll", async ({ page }) => {
    await page.goto("/pages/blog/");
    await expect(page.locator("h1")).toHaveText("Blog");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const menu = page.locator(".menu-toggle");
    await menu.focus();
    await page.keyboard.press("Enter");
    const link = page.locator("#site-nav").getByRole("link", { name: "Blog" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  });
});

const fitBands = [
  [0, "unlikely"],
  [1, "unlikely"],
  [2, "unlikely"],
  [3, "unlikely"],
  [4, "possible"],
  [5, "possible"],
  [6, "possible"],
  [7, "strong"],
  [8, "strong"],
  [9, "strong"],
  [10, "strong"],
  [11, "strong"],
  [12, "strong"],
  [13, "strong"],
];

test("prt survey scores yes answers into three bands", () => {
  expect(QUESTIONS).toHaveLength(13);
  expect(new Set(QUESTIONS.map((question) => question.id)).size).toBe(13);
  const withNa = QUESTIONS.filter((question) =>
    (question.choices || []).some((choice) => choice.value === "na"),
  );
  expect(withNa.map((question) => question.id)).toEqual(["past-healing"]);

  for (const [count, band] of fitBands) {
    const result = resultForYesCount(count);
    expect(result.band, `${count} yes`).toBe(band);
    expect(result.body).toContain(`You answered yes to ${count} of 13.`);
    if (band === "unlikely") {
      expect(result.title).toBe("Not a good candidate");
      expect(result.body).toBe(
        `You answered yes to ${count} of 13. You are not a good candidate for this type of coaching.`,
      );
    } else {
      expect(result.body).toContain("This is not a diagnosis and not a guarantee.");
      expect(result.body).toContain("Coaching is not medical care.");
    }
  }

  expect(resultForYesCount(-1)).toBeNull();
  expect(resultForYesCount(14)).toBeNull();
  expect(resultForYesCount(1.5)).toBeNull();
});

async function answerFitCheck(page, yesCount) {
  const questions = page.locator(".fit-question");
  await expect(questions).toHaveCount(QUESTIONS.length);
  for (let index = 0; index < QUESTIONS.length; index += 1) {
    const choice = index < yesCount ? "Yes" : "No";
    await questions.nth(index).getByRole("radio", { name: choice, exact: true }).check();
  }
}

test("prt survey returns a result without storing answers", async ({ page }) => {
  const leaks = [];
  page.on("request", (request) => {
    const body = request.postData() || "";
    if (body.includes("no-injury") || body.includes("past-healing") || body.includes("people pleaser")) {
      leaks.push(request.url());
    }
  });

  await page.goto("/pages/prt-survey/");
  await expect(page.locator("h1")).toHaveText("PRT Survey");
  await expect(page.locator("#prt-survey")).toContainText(
    "Your answers only occur on this page and are not stored, saved, or sent anywhere.",
  );
  await expect(page.locator("#prt-survey")).toContainText(
    "This is not medical care and not a diagnosis.",
  );
  await expect(page.locator("#fit-form input[type='email'], #fit-form input[type='text']")).toHaveCount(0);
  const questionBox = await page.evaluate(() => {
    const field = document.querySelector(".fit-question");
    const legend = field.querySelector("legend").getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const style = getComputedStyle(field);
    const border = parseFloat(style.borderTopWidth);
    const padLeft = parseFloat(style.paddingLeft);
    return (
      legend.top >= box.top + border - 1 &&
      legend.bottom <= box.bottom - border + 1 &&
      legend.left >= box.left + border + padLeft - 1 &&
      legend.right <= box.right - border + 1
    );
  });
  expect(questionBox).toBe(true);
  await expect(page.locator("#fit-form")).not.toHaveAttribute("action", /.+/);
  await expect(page.locator("#fit-result")).toBeHidden();

  const source = await (await page.request.get("/pages/prt-survey/")).text();
  for (const question of QUESTIONS) {
    expect(source, question.id).toContain(question.text);
  }
  const fullText = await (await page.request.get("/llms-full.txt")).text();
  for (const question of QUESTIONS) {
    expect(fullText, question.id).toContain(question.text);
  }

  await page.evaluate(() => {
    window.__storageWrites = [];
    const remember = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      window.__storageWrites.push(String(key));
      return remember.call(this, key, value);
    };
    window.__fitEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "prt_survey_completed" || name === "form_error_shown") {
        window.__fitEvents.push({ name, ...properties });
      }
      return capture(name, properties);
    };
    window.__formLogs = [];
    if (typeof window.posthog.captureLog === "function") {
      const captureLog = window.posthog.captureLog.bind(window.posthog);
      window.posthog.captureLog = (record) => {
        window.__formLogs.push(record);
        return captureLog(record);
      };
    }
  });

  await expect(page.getByRole("radio", { name: "N/A", exact: true })).toHaveCount(1);
  const questions = page.locator(".fit-question");
  for (let index = 0; index < QUESTIONS.length - 1; index += 1) {
    await questions.nth(index).getByRole("radio", { name: "Yes", exact: true }).check();
  }
  await page.getByRole("button", { name: "See my result" }).click();
  await expect(page.locator("#fit-status")).toContainText("Answer every question.");
  await expect(page.locator("#fit-result")).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__fitEvents)).toEqual([
    { name: "form_error_shown", placement: "prt-survey", reason: "incomplete" },
  ]);
  await expect.poll(() => page.evaluate(() => window.__formLogs)).toEqual([]);

  await questions.nth(QUESTIONS.length - 1).getByRole("radio", { name: "No", exact: true }).check();
  await page.getByRole("button", { name: "See my result" }).click();

  const strong = resultForYesCount(QUESTIONS.length - 1);
  const result = page.locator("#fit-result");
  await expect(result).toBeVisible();
  await expect(result).toHaveAttribute("data-band", "strong");
  await expect(result.locator("h2")).toHaveText(strong.title);
  await expect(result).toContainText(strong.body);
  await expect(page).toHaveURL(/\/pages\/prt-survey\/$/);
  await expect(result.getByRole("link", { name: "Book a free evaluation call" })).toHaveAttribute(
    "href",
    evaluationCall,
  );

  await page.locator(".fit-question").first().getByRole("radio", { name: "No", exact: true }).check();
  await expect(result).toBeHidden();

  for (const [count, band] of [
    [7, "strong"],
    [6, "possible"],
    [4, "possible"],
    [3, "unlikely"],
    [0, "unlikely"],
  ]) {
    await answerFitCheck(page, count);
    await page.getByRole("button", { name: "See my result" }).click();
    const scored = resultForYesCount(count);
    await expect(result).toHaveAttribute("data-band", band);
    await expect(result.locator("h2")).toHaveText(scored.title);
    await expect(result).toContainText(scored.body);
    await expect(result.locator("[data-fit-body] strong")).toHaveText(`${count} of 13`);
    await expect(result.locator("[data-fit-doctor]")).toHaveCount(0);
  }

  await questions.nth(1).getByRole("radio", { name: "N/A", exact: true }).check();
  for (let index = 0; index < QUESTIONS.length; index += 1) {
    if (index === 1) continue;
    await questions.nth(index).getByRole("radio", { name: "Yes", exact: true }).check();
  }
  await page.getByRole("button", { name: "See my result" }).click();
  const withNa = resultForYesCount(QUESTIONS.length - 1);
  await expect(result).toHaveAttribute("data-band", "strong");
  await expect(result).toContainText("You answered yes to 12 of 13.");
  await expect(result).toContainText(withNa.body);

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(result).toBeHidden();
  await expect(page.locator(".fit-question input:checked")).toHaveCount(0);

  expect(leaks).toEqual([]);
  const writes = await page.evaluate(() => window.__storageWrites);
  expect(
    writes.filter(
      (key) => key !== "__support__" && key !== "__mplssupport__" && !key.startsWith("ph_"),
    ),
  ).toEqual([]);

  const events = await page.evaluate(() => window.__fitEvents);
  const completed = events.filter((event) => event.name === "prt_survey_completed");
  expect(completed.map((event) => event.band)).toEqual([
    "strong",
    "strong",
    "possible",
    "possible",
    "unlikely",
    "unlikely",
    "strong",
  ]);
  for (const event of completed) {
    expect(Object.keys(event).sort()).toEqual(["band", "name"]);
  }

  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav.getByRole("link", { name: "PRT Survey" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "My Story", exact: true })).not.toHaveAttribute(
    "aria-current",
    "page",
  );

  const results = await new AxeBuilder({ page }).analyze();
  const blocking = seriousViolations(results);
  expect(blocking, formatViolations(blocking)).toEqual([]);
});

test("the survey link sits under the pain icons", async ({ page }) => {
  await openPage(page);

  const survey = page.getByRole("link", { name: surveyCtaName });
  await expect(survey).toBeVisible();
  await expect(survey).toHaveAttribute("href", "/pages/prt-survey/");
  await expect(survey).toHaveCSS("background-color", "rgb(208, 18, 26)");
  await expect(survey).toHaveCSS("font-family", /Bangers/);

  const place = await page.evaluate(() => {
    const cards = document.querySelector("#understanding .pain-row").getBoundingClientRect();
    const link = document.querySelector("[data-prt-survey='understanding']").getBoundingClientRect();
    return {
      belowCards: link.top >= cards.bottom - 1,
      centered: Math.abs(link.left + link.width / 2 - (cards.left + cards.width / 2)),
      narrower: link.width < cards.width - 8,
    };
  });
  expect(place.belowCards).toBe(true);
  expect(place.centered).toBeLessThan(2);
  expect(place.narrower).toBe(true);

  await page.evaluate(() => {
    window.__surveyNav = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "prt_survey_clicked") {
        window.__surveyNav.push({ name, placement: properties.placement });
      }
      return capture(name, properties);
    };
  });
  await clickWithoutLeaving(survey);
  await expect
    .poll(() => page.evaluate(() => window.__surveyNav))
    .toEqual([{ name: "prt_survey_clicked", placement: "understanding" }]);
});

test.describe("prt survey on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("question text stays in the card and above the choices", async ({ page }) => {
    await page.goto("/pages/prt-survey/");
    await expect(page.locator(".fit-question")).toHaveCount(QUESTIONS.length);

    const broken = await page.evaluate(() =>
      [...document.querySelectorAll(".fit-question")].flatMap((field) => {
        const legend = field.querySelector("legend").getBoundingClientRect();
        const box = field.getBoundingClientRect();
        const style = getComputedStyle(field);
        const border = parseFloat(style.borderTopWidth);
        const padLeft = parseFloat(style.paddingLeft);
        const inside =
          legend.top >= box.top + border - 1 &&
          legend.bottom <= box.bottom - border + 1 &&
          legend.left >= box.left + border + padLeft - 1 &&
          legend.right <= box.right - border + 1;
        const clear = [...field.querySelectorAll(".fit-choices label")].every((label) => {
          return legend.bottom <= label.getBoundingClientRect().top + 1;
        });
        if (inside && clear) return [];
        return [field.querySelector("legend").textContent];
      }),
    );
    expect(broken).toEqual([]);
  });

  test("the questions fit and the menu opens", async ({ page }) => {
    await page.goto("/pages/prt-survey/");
    await expect(page.locator("h1")).toHaveText("PRT Survey");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await answerFitCheck(page, 5);
    await page.getByRole("button", { name: "See my result" }).click();
    const result = page.locator("#fit-result");
    await expect(result).toHaveAttribute("data-band", "possible");
    await expect(result).toContainText(resultForYesCount(5).body);

    const call = result.getByRole("link", { name: "Book a free evaluation call" });
    await call.scrollIntoViewIfNeeded();
    const box = await call.boundingBox();
    expect(box.width).toBeGreaterThan(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    const after = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(after).toBeLessThanOrEqual(1);

    const menu = page.locator(".menu-toggle");
    await menu.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#site-nav").getByRole("link", { name: "PRT Survey" })).toHaveCount(0);
    const link = page.locator("#site-nav").getByRole("link", { name: "My Story" });
    await expect(link).toBeVisible();
    await expect(link).not.toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  });
});

const pages = [
  {
    name: "home",
    url: "/",
    script: "pages/home/page.js",
    stylesheet: "css/style.css",
    icon: "images/favicon.png",
  },
  {
    name: "my-story",
    url: "/pages/my-story/",
    script: "page.js",
    stylesheet: "../../css/style.css",
    icon: "../../images/favicon.png",
  },
  {
    name: "paid",
    url: "/pages/paid/",
    script: "page.js",
    stylesheet: "../../css/style.css",
    icon: "../../images/favicon.png",
  },
  {
    name: "workshops",
    url: "/pages/workshops/",
    script: "page.js",
    stylesheet: "../../css/style.css",
    icon: "../../images/favicon.png",
  },
  {
    name: "prt-survey",
    url: "/pages/prt-survey/",
    script: "page.js",
    stylesheet: "../../css/style.css",
    icon: "../../images/favicon.png",
  },
  {
    name: "blog",
    url: "/pages/blog/",
    script: "page.js",
    stylesheet: "../../css/style.css",
    icon: "../../images/favicon.png",
  },
];

function list(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter(
    (entry) => !entry.name.startsWith("."),
  );
}

test("files live in the documented folders", async () => {
  const looseAssets = list(".")
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /\.(css|js|png|jpe?g|svg|webp|gif)$/i.test(name))
    .filter((name) => name !== "playwright.config.js");
  expect(looseAssets, "scripts, styles, and images belong in pages/, shared/, css/, images/").toEqual([]);

  for (const gone of ["design", "components", "js", "my-story"]) {
    expect(existsSync(gone), `${gone}/ no longer exists`).toBe(false);
  }

  expect(existsSync("index.html")).toBe(true);
  expect(existsSync("css/style.css")).toBe(true);
  expect(existsSync("images/comic_hero_banner.png")).toBe(true);

  expect(
    list("shared").map((entry) => entry.name).sort(),
    "shared/ holds only code used by every page",
  ).toEqual([
    "chat-launcher.js",
    "chat-panel.js",
    "chat-session.js",
    "chat.js",
    "footer.js",
    "form-error.js",
    "header.js",
    "menu.js",
    "newsletter.js",
    "posthog.js",
    "promo-banner.js",
    "tracing.js",
    "tracking.js",
  ]);

  const pageFolders = list("pages");
  expect(pageFolders.filter((entry) => entry.isFile()), "pages/ holds only page folders").toEqual([]);
  expect(
    pageFolders.map((entry) => entry.name).sort(),
    "every folder in pages/ is in the pages list in this test",
  ).toEqual(pages.map((entry) => entry.name).sort());

  const sitemapText = readFileSync("sitemap.xml", "utf8");
  for (const { name } of pages) {
    expect(existsSync(`pages/${name}/page.js`), `pages/${name}/page.js`).toBe(true);
    if (name === "home") {
      expect(existsSync("pages/home/index.html"), "home HTML stays in root").toBe(false);
    } else {
      expect(existsSync(`pages/${name}/index.html`), `pages/${name}/index.html`).toBe(true);
      expect(sitemapText, `sitemap lists ${name}`).toContain(
        `https://excelsior-prt.com/pages/${name}/`,
      );
    }
  }
});

for (const { url, script, stylesheet, icon } of pages) {
  test(`${url} loads its script and styles from the right folders`, async ({ page }) => {
    const failures = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (response.url().startsWith("http://127.0.0.1:3000") && response.status() >= 400) {
        failures.push(`${response.status()} ${response.url()}`);
      }
    });

    await page.goto(url);
    await expect(page.locator("h1")).toBeVisible();
    await page.waitForFunction(() =>
      [...document.images].every((img) => img.complete),
    );

    await expect(page.locator('script[type="module"]')).toHaveAttribute("src", script);
    await expect(page.locator('link[rel="stylesheet"][href$="style.css"]')).toHaveAttribute(
      "href",
      stylesheet,
    );
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", icon);

    expect(failures).toEqual([]);
    expect(errors).toEqual([]);

    const ogImage = await page
      .locator('meta[property="og:image"]')
      .getAttribute("content");
    expect(ogImage).toMatch(/^https:\/\/excelsior-prt\.com\/images\//);
    const preview = await page.request.get(new URL(ogImage).pathname);
    expect(preview.ok(), ogImage).toBeTruthy();

    const imageSources = await page.evaluate(() =>
      [...document.images].map((img) => new URL(img.src).pathname),
    );
    for (const src of imageSources) {
      expect(src, "page images come from images/").toMatch(/^\/images\//);
    }
  });
}

test("an unknown path shows the 404 page", async ({ page }) => {
  for (const path of ["/blah", "/no/such/page"]) {
    const response = await page.goto(path);
    expect(response.status(), path).toBe(404);
    await expect(page.locator("h1")).toHaveText("404 — Page not found");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
      "href",
      "/images/favicon.png",
    );
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(
      page.locator(".promo-banner").getByRole("link", { name: "See the Data" }),
    ).toHaveAttribute("href", "/#data");
  }

  const background = await page.evaluate(
    () => getComputedStyle(document.body).backgroundColor,
  );
  expect(background).toBe("rgb(29, 78, 216)");

  await page.evaluate(() => {
    window.__notFoundEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      if (name === "not_found_home_clicked") window.__notFoundEvents.push({ name });
      return capture(name, properties);
    };
  });
  const home = page.getByRole("link", { name: "Back to Excelsior" });
  await home.evaluate((element) => {
    element.addEventListener("click", (event) => event.preventDefault());
  });
  await home.dispatchEvent("click", { bubbles: true });
  await expect
    .poll(() => page.evaluate(() => window.__notFoundEvents))
    .toEqual([{ name: "not_found_home_clicked" }]);

  await page.goto("/blah");
  await page.getByRole("link", { name: "Back to Excelsior" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("h1")).toHaveText("Excelsior");
});

test.describe("404 on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the page fits and the way home is visible", async ({ page }) => {
    const response = await page.goto("/blah");
    expect(response.status()).toBe(404);

    const home = page.getByRole("link", { name: "Back to Excelsior" });
    await expect(home).toBeVisible();
    await expect(page.locator(".site-nav").getByRole("link", { name: "My Story" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

const chatRoute = `${chatEndpoint}/**`;
const turnstileRoute = "https://challenges.cloudflare.com/turnstile/v0/api.js*";
const chatDisclaimer =
  "Hi, I'm an AI Assistant named Purdy. This chat is for education only and doesn't replace medical care. Please don't share your name, contact details, or private health information.";

function sse(events) {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

function turnstileStub() {
  return `window.turnstile = {
    render(element, options) {
      window.__turnstile = { renders: 1, resets: 0, executes: 0, options };
      queueMicrotask(() => options.callback("test-token"));
      return "widget-1";
    },
    execute() {
      window.__turnstile.executes += 1;
    },
    reset() {
      window.__turnstile.resets += 1;
      const token = "test-token-" + window.__turnstile.resets;
      queueMicrotask(() => window.__turnstile.options.callback(token));
    },
  };`;
}

async function installTurnstile(page) {
  await page.route(turnstileRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: turnstileStub(),
    }),
  );
}

async function installChat(page, { enabled = true, status = 200, onChat } = {}) {
  await page.unroute(chatRoute).catch(() => {});
  await page.route(chatRoute, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/v1/status") {
      if (status !== 200) {
        return route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, reason: "error", message: "Chat is unavailable." }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ enabled }),
      });
    }
    if (!onChat) {
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sse([
          { type: "delta", text: "Hello" },
          { type: "done", trace_id: "trace-1", session_token: "sess-1", crisis: false },
        ]),
      });
    }
    return onChat(route);
  });
}

async function showLauncher(page, url = "/") {
  await page.goto(url);
  const launcher = page.locator("[data-chat-launcher]");
  await expect(launcher).toHaveAttribute("data-chat-status", "on");
  await expect(launcher).toBeVisible();
  return launcher;
}

async function openChat(page, url = "/") {
  const launcher = await showLauncher(page, url);
  await launcher.click();
  const panel = page.locator("#chat-panel");
  await expect(panel).toBeVisible();
  await expect(page.locator("#chat-input")).toBeFocused();
  return { launcher, panel };
}

// Stands in for the phone's visualViewport, which a desktop browser cannot shrink.
async function installFakeViewport(page, { layout }) {
  await page.addInitScript((layoutHeight) => {
    const listeners = [];
    const fake = {
      height: layoutHeight,
      width: window.innerWidth,
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      scale: 1,
      addEventListener(type, fn) {
        if (type === "resize" || type === "scroll") listeners.push(fn);
      },
      removeEventListener() {},
    };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    window.__chatViewport = { fake, listeners, inner: null };
    const realInner = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      get: () => window.__chatViewport.inner ?? realInner.get.call(window),
    });
  }, layout);
}

async function setFakeViewport(page, { height, offsetTop, inner }) {
  return page.evaluate(
    async ({ height, offsetTop, inner }) => {
      const state = window.__chatViewport;
      state.fake.height = height;
      state.fake.offsetTop = offsetTop;
      state.inner = inner;
      state.listeners.forEach((fn) => fn());
      window.dispatchEvent(new Event("resize"));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
      };
      const panel = document.querySelector("#chat-panel");
      const disclaimer = panel.querySelector(".chat-disclaimer");
      const log = panel.querySelector(".chat-log");
      return {
        keyboard: panel.dataset.keyboard || "",
        style: {
          top: panel.style.top,
          bottom: panel.style.bottom,
          height: panel.style.height,
          maxHeight: panel.style.maxHeight,
        },
        panel: box(panel),
        panelOverflows: panel.scrollHeight > panel.clientHeight + 1,
        form: box(panel.querySelector(".chat-form")),
        input: box(panel.querySelector("#chat-input")),
        head: box(panel.querySelector(".chat-head")),
        disclaimer: disclaimer.hidden ? null : box(disclaimer),
        disclaimerClipped: disclaimer.scrollHeight > disclaimer.clientHeight + 1,
        tail: getComputedStyle(disclaimer, "::before").display,
        log: box(log),
        logAtEnd: log.scrollHeight - log.scrollTop - log.clientHeight < 4,
      };
    },
    { height, offsetTop, inner },
  );
}

function expectPanelFillsVisibleArea(geo, { visible, offsetTop }) {
  const band = { top: offsetTop, bottom: offsetTop + visible };
  expect(geo.input.top, "question box is above the keyboard").toBeGreaterThanOrEqual(band.top);
  expect(geo.input.bottom, "question box is above the keyboard").toBeLessThanOrEqual(band.bottom);
  expect(geo.panelOverflows, "nothing is pushed out of the panel").toBe(false);
  expect(geo.form.bottom).toBeLessThanOrEqual(geo.panel.bottom);
  expect(Math.abs(geo.panel.top - band.top), "panel starts at the top of the visible area").toBeLessThan(1.5);
  expect(Math.abs(geo.panel.bottom - band.bottom), "panel ends right above the keyboard").toBeLessThan(1.5);
  expect(geo.head.top).toBeGreaterThanOrEqual(band.top);
  expect(geo.keyboard).toMatch(/^(open|tight|squeeze)$/);
}

async function watchChatEvents(page) {
  await page.waitForFunction(() => window.posthog && typeof window.posthog.capture === "function");
  await page.evaluate(() => {
    window.__chatEvents = [];
    const capture = window.posthog.capture.bind(window.posthog);
    window.posthog.capture = (name, properties) => {
      window.__chatEvents.push({ name, properties: properties || {} });
      return capture(name, properties);
    };
    window.posthog.captureTraceFeedback = (traceId, feedback) => {
      window.__chatTrace = { traceId, feedback };
    };
  });
}

test("blog posts bind chat and the Turnstile site key is set", () => {
  const key = readFileSync("shared/chat.js", "utf8").match(/TURNSTILE_SITE_KEY = "([^"]+)"/)[1];
  expect(key).toMatch(/^0x4[A-Za-z0-9_-]{15,}$/);
  expect(key).not.toContain("SLOT");
  expect(readFileSync("shared/posthog.js", "utf8")).toContain(
    "excelsior-chat.john-vajda.workers.dev",
  );
  for (const post of posts) {
    expect(readFileSync(`pages/blog/${post.slug}/page.js`, "utf8"), post.slug).toContain(
      "bindChat()",
    );
  }
});

test.describe("chat", () => {
  test.beforeEach(async ({ page }) => {
    await installTurnstile(page);
    await installChat(page);
  });

  test("the launcher is visible on every page when chat is on", async ({ page }) => {
    for (const { url } of pages) {
      const launcher = await showLauncher(page, url);
      await expect(launcher).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("the launcher has a chat icon and a red glow ring that stops when the panel opens", async ({ page }) => {
    const launcher = await showLauncher(page);
    await expect(launcher).toHaveAccessibleName("Ask a question");
    await expect(launcher.locator("svg.chat-launcher-spark")).toBeVisible();

    const ring = () =>
      launcher.evaluate((el) => {
        const style = getComputedStyle(el, "::before");
        return { animation: style.animationName, display: style.display, image: style.backgroundImage };
      });
    const closed = await ring();
    expect(closed.display).not.toBe("none");
    expect(closed.image).toContain("conic-gradient");
    expect(closed.image).toContain("rgb(208, 18, 26)");
    expect(closed.animation).toBe("chat-glow-spin");

    await launcher.click();
    await expect(page.locator("#chat-panel")).toBeVisible();
    expect((await ring()).display).toBe("none");
  });

  test("the launcher glow holds still when reduced motion is on", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const launcher = await showLauncher(page);
    const state = await launcher.evaluate((el) => {
      const style = getComputedStyle(el, "::before");
      return { animation: style.animationName, display: style.display };
    });
    expect(state.animation).toBe("none");
    expect(state.display).not.toBe("none");
  });

  test("the launcher stays hidden when chat is off", async ({ page }) => {
    await installChat(page, { enabled: false });
    await page.goto("/");
    const launcher = page.locator("[data-chat-launcher]");
    await expect(launcher).toHaveAttribute("data-chat-status", "off");
    await expect(launcher).toBeHidden();
  });

  test("the launcher stays hidden when status fails", async ({ page }) => {
    await installChat(page, { status: 503 });
    await page.goto("/");
    const launcher = page.locator("[data-chat-launcher]");
    await expect(launcher).toHaveAttribute("data-chat-status", "error");
    await expect(launcher).toBeHidden();
  });

  test("the session script loads on the first click", async ({ page }) => {
    const requests = [];
    page.on("request", (request) => {
      if (request.url().includes("chat-session.js")) requests.push(request.url());
    });
    const launcher = await showLauncher(page);
    expect(requests).toEqual([]);
    await launcher.click();
    await expect(page.locator("#chat-panel")).toBeVisible();
    expect(requests.length).toBeGreaterThan(0);
  });

  // Sizes are CSS pixels. layout is the page area with the keyboard closed. visible is
  // the area left above the keyboard and its toolbar. offsetTop is how far the phone
  // has panned the visible area down inside the page. The iPhone 16 numbers come from
  // Chrome and Firefox screenshots on a real iPhone 16. innerHeight is set to the
  // visible height for the Firefox case, because some iPhone browsers report it that way.
  const keyboardCases = [
    { name: "iPhone 16 Chrome", width: 393, layout: 659, visible: 335, offsetTop: 0, innerFollows: false, level: "open" },
    { name: "iPhone 16 Chrome, panned", width: 393, layout: 659, visible: 335, offsetTop: 170, innerFollows: false, level: "open" },
    { name: "iPhone 16 Firefox", width: 393, layout: 690, visible: 350, offsetTop: 120, innerFollows: true, level: "open" },
    { name: "iPhone SE", width: 375, layout: 548, visible: 290, offsetTop: 0, innerFollows: false, level: "tight" },
    { name: "iPhone 16 Pro Max", width: 430, layout: 740, visible: 420, offsetTop: 60, innerFollows: false, level: "open" },
  ];

  for (const size of keyboardCases) {
    test(`keyboard open on ${size.name}: the question box and the intro stay in view`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: size.width, height: size.layout });
      await installFakeViewport(page, size);
      await installChat(page, {
        onChat: (route) =>
          route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body: sse([
              { type: "delta", text: Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long answer.`).join("\n\n") },
              { type: "done", trace_id: "trace-kb", session_token: "sess-kb", crisis: false },
            ]),
          }),
      });
      await openChat(page);

      const closed = await setFakeViewport(page, { height: size.layout, offsetTop: 0, inner: size.layout });
      expect(closed.keyboard).toBe("");
      expect(closed.style).toEqual({ top: "", bottom: "", height: "", maxHeight: "" });

      const open = await setFakeViewport(page, {
        height: size.visible,
        offsetTop: size.offsetTop,
        inner: size.innerFollows ? size.visible : size.layout,
      });
      expectPanelFillsVisibleArea(open, size);
      expect(open.keyboard, "layout step").toBe(size.level);
      expect(open.disclaimer, "intro bubble is shown").not.toBeNull();
      expect(open.disclaimerClipped, "intro text is not cut off").toBe(false);
      expect(open.disclaimer.top).toBeGreaterThanOrEqual(open.panel.top);
      expect(open.disclaimer.bottom).toBeLessThanOrEqual(open.form.top);
      expect(open.tail).not.toBe("none");

      await page.locator("#chat-input").fill("Can PRT help?");
      await page.locator("#chat-input").press("Enter");
      await expect(page.locator(".chat-answer")).toContainText("Line 12");
      const talking = await setFakeViewport(page, {
        height: size.visible,
        offsetTop: size.offsetTop,
        inner: size.innerFollows ? size.visible : size.layout,
      });
      expectPanelFillsVisibleArea(talking, size);
      expect(talking.disclaimer).toBeNull();
      expect(talking.log.height).toBeGreaterThan(60);
      expect(talking.logAtEnd, "newest message is in view").toBe(true);

      const after = await setFakeViewport(page, { height: size.layout, offsetTop: 0, inner: size.layout });
      expect(after.keyboard).toBe("");
      expect(after.style).toEqual({ top: "", bottom: "", height: "", maxHeight: "" });
      expect(after.input.bottom).toBeLessThanOrEqual(size.layout + 1);
    });
  }

  test("wide screen: the panel lifts above an on-screen keyboard and ignores a toolbar-sized change", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installFakeViewport(page, { layout: 720 });
    await openChat(page);
    const layout = await page.evaluate(() => document.documentElement.clientHeight);

    const toolbar = await setFakeViewport(page, { height: layout - 40, offsetTop: 0, inner: layout });
    expect(toolbar.style).toEqual({ top: "", bottom: "", height: "", maxHeight: "" });
    expect(toolbar.keyboard).toBe("");

    const open = await setFakeViewport(page, { height: layout - 320, offsetTop: 0, inner: layout });
    expect(open.keyboard).toBe("open");
    expect(open.style.bottom).toBe("332px");
    expect(open.style.maxHeight).toBe(`${layout - 320 - 36}px`);
    expect(open.panelOverflows).toBe(false);
    expect(open.panel.bottom).toBeLessThanOrEqual(layout - 320);
    expect(open.input.bottom).toBeLessThanOrEqual(open.panel.bottom);
    expect(open.disclaimerClipped).toBe(false);

    const closed = await setFakeViewport(page, { height: layout, offsetTop: 0, inner: layout });
    expect(closed.style).toEqual({ top: "", bottom: "", height: "", maxHeight: "" });
  });

  test("the open panel covers the launcher and closing brings it back", async ({ page }) => {
    const { launcher, panel } = await openChat(page);
    const covered = await launcher.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const points = [
        [rect.left + 2, rect.top + 2],
        [rect.right - 2, rect.top + 2],
        [rect.left + 2, rect.bottom - 2],
        [rect.right - 2, rect.bottom - 2],
        [rect.left + rect.width / 2, rect.top + rect.height / 2],
      ];
      return points.every(([x, y]) => document.elementFromPoint(x, y)?.closest("#chat-panel"));
    });
    expect(covered).toBe(true);

    await page.getByRole("button", { name: "Close chat" }).click();
    await expect(panel).toBeHidden();
    await expect(launcher).toBeVisible();
    await expect(launcher).toBeFocused();
    const top = await launcher.evaluate((el) => document.elementFromPoint(
      el.getBoundingClientRect().left + 4,
      el.getBoundingClientRect().top + 4,
    ) === el || el.contains(document.elementFromPoint(
      el.getBoundingClientRect().left + 4,
      el.getBoundingClientRect().top + 4,
    )));
    expect(top).toBe(true);
  });

  test("the keyboard opens the panel and escape closes it", async ({ page }) => {
    const launcher = await showLauncher(page);
    await launcher.focus();
    await page.keyboard.press("Enter");
    const input = page.locator("#chat-input");
    await expect(input).toBeFocused();
    await expect(launcher).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#chat-title")).toHaveText("Ask Purdy");
    await expect(page.locator("#chat-panel").getByRole("link", { name: "Book a session" })).toHaveCount(0);
    await expect(page.locator(".chat-disclaimer")).toHaveText(chatDisclaimer);
    await expect(input).toHaveAttribute("placeholder", "Ask me anything…");
    // The label stays for screen readers but is not drawn.
    await expect(page.locator("#chat-panel .chat-label")).toHaveCSS("width", "1px");
    await expect(page.getByLabel("Your question")).toHaveCount(1);
    const fieldBox = await input.boundingBox();
    const sendBox = await page.getByRole("button", { name: "Send" }).boundingBox();
    expect(sendBox.x).toBeGreaterThanOrEqual(fieldBox.x);
    expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(fieldBox.x + fieldBox.width + 1);
    expect(sendBox.y).toBeGreaterThanOrEqual(fieldBox.y);
    expect(sendBox.y + sendBox.height).toBeLessThanOrEqual(fieldBox.y + fieldBox.height + 1);
    const closeButton = page.getByRole("button", { name: "Close chat" });
    await expect(closeButton).not.toHaveText(/Close/);
    const closeBox = await closeButton.boundingBox();
    const panelBox = await page.locator("#chat-panel").boundingBox();
    expect(closeBox.y).toBeLessThan(panelBox.y + 40);
    expect(closeBox.x + closeBox.width).toBeGreaterThan(panelBox.x + panelBox.width - 40);
    const typingBorder = await page.locator(".chat-typing").evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(typingBorder).toBe("0px");

    await input.press("Shift+Enter");
    await expect(input).toHaveValue("\n");
    await expect(page.locator(".chat-user")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(page.locator("#chat-panel")).toBeHidden();
    await expect(launcher).toBeFocused();
    await expect(launcher).toHaveAttribute("aria-expanded", "false");
  });

  test("the intro bubble shows on a new chat and hides after the first question", async ({ page }) => {
    const { launcher } = await openChat(page);
    const disclaimer = page.locator(".chat-disclaimer");
    await expect(disclaimer).toBeVisible();
    await expect(disclaimer).toHaveText(chatDisclaimer);

    const input = page.locator("#chat-input");
    await input.fill("   ");
    await input.press("Enter");
    await expect(disclaimer).toBeVisible();
    await expect(page.locator(".chat-user")).toHaveCount(0);

    await input.fill("I have frozen shoulder");
    await input.press("Enter");
    await expect(page.locator(".chat-user")).toHaveText("I have frozen shoulder");
    await expect(disclaimer).toBeHidden();
    await expect(page.locator("#chat-title")).toBeVisible();
    await expect(page.locator(".chat-portrait")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.locator("#chat-panel")).toBeHidden();
    await launcher.click();
    await expect(page.locator("#chat-panel")).toBeVisible();
    await expect(disclaimer).toBeHidden();
    await expect(page.locator(".chat-user")).toHaveText("I have frozen shoulder");

    await page.reload();
    const launcherAfter = page.locator("[data-chat-launcher]");
    await expect(launcherAfter).toHaveAttribute("data-chat-status", "on");
    await launcherAfter.click();
    await expect(page.locator(".chat-disclaimer")).toBeVisible();
    await expect(page.locator(".chat-user")).toHaveCount(0);
  });

  test("Purdy's portrait sits in the upper right", async ({ page }) => {
    for (const url of ["/", "/pages/my-story/", `/pages/blog/${posts[0].slug}/`]) {
      const { panel } = await openChat(page, url);
      const portrait = panel.locator(".chat-portrait");
      const title = page.locator("#chat-title");
      await expect(portrait).toBeVisible();
      await expect(portrait).toHaveAttribute("alt", "Purdy");
      await expect(portrait).toHaveAttribute("src", /\/images\/purdy_face\.png$/);
      await expect.poll(() => portrait.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

      const titleBox = await title.boundingBox();
      const faceBox = await portrait.boundingBox();
      const panelBox = await panel.boundingBox();
      expect(faceBox.x).toBeGreaterThan(titleBox.x + titleBox.width - 1);
      expect(faceBox.y).toBeLessThanOrEqual(titleBox.y + 1);
      expect(faceBox.x + faceBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      expect(faceBox.height).toBeGreaterThan(titleBox.height);
      expect(faceBox.height).toBeLessThan(titleBox.width);
      await page.keyboard.press("Escape");
    }
  });

  test("a reply streams, links stay safe, and the next message uses the session", async ({ page }) => {
    const posted = [];
    await installChat(page, {
      onChat(route) {
        posted.push(route.request().postDataJSON());
        const first = posted.length === 1;
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse(
            first
              ? [
                  {
                    type: "delta",
                    text: "See [x](https://evil.example) then [book](https://calendar.app.google/",
                  },
                  { type: "delta", text: "LhusgHxA3a143yUF6)." },
                  { type: "done", trace_id: "trace-1", session_token: "sess-1", crisis: false },
                ]
              : [
                  { type: "delta", text: "Again" },
                  { type: "done", trace_id: "trace-2", session_token: "sess-2", crisis: false },
                ],
          ),
        });
      },
    });

    await page.goto("/");
    await watchChatEvents(page);
    const launcher = page.locator("[data-chat-launcher]");
    await expect(launcher).toBeVisible();
    await launcher.click();
    await expect(page.locator(".chat-disclaimer")).toHaveText(chatDisclaimer);

    const input = page.locator("#chat-input");
    await input.fill("What is PRT?");
    await input.press("Enter");
    const answer = page.locator(".chat-answer");
    await expect(answer).toContainText("See [x](https://evil.example) then");
    const book = answer.getByRole("link", { name: "book" });
    await expect(book).toHaveAttribute("href", evaluationCall);
    await expect(book).toHaveAttribute("target", "_blank");
    await expect(book).toHaveAttribute("rel", /noopener/);
    await expect(answer.getByRole("link")).toHaveCount(1);
    await expect(page.locator(".chat-typing")).toBeHidden();

    await input.fill("Thanks");
    await input.press("Enter");
    await expect(page.locator(".chat-answer").nth(1)).toHaveText("Again");

    expect(posted[0].turnstile_token).toBe("test-token");
    expect(posted[0].session_token).toBeUndefined();
    expect(posted[0].messages).toEqual([{ role: "user", content: "What is PRT?" }]);
    expect(posted[1].session_token).toBe("sess-1");
    expect(posted[1].turnstile_token).toBeUndefined();
    expect(posted[1].messages.at(-1)).toEqual({ role: "user", content: "Thanks" });

    const thumbs = page.locator(".chat-feedback").first();
    await expect(thumbs.locator("img")).toHaveCount(2);
    await thumbs.getByRole("button", { name: "Thumbs up" }).click();

    const events = await page.evaluate(() => window.__chatEvents);
    const chatEvents = events.filter((event) =>
      ["coaching_agent_opened", "coaching_agent_message_sent", "coaching_agent_feedback"].includes(
        event.name,
      ),
    );
    expect(chatEvents).toEqual([
      { name: "coaching_agent_opened", properties: {} },
      { name: "coaching_agent_message_sent", properties: { turn: 1 } },
      { name: "coaching_agent_message_sent", properties: { turn: 2 } },
      {
        name: "coaching_agent_feedback",
        properties: { $ai_trace_id: "trace-1", rating: "up" },
      },
    ]);
    for (const event of chatEvents) {
      expect(JSON.stringify(event)).not.toContain("What is PRT?");
      expect(JSON.stringify(event)).not.toContain("Thanks");
    }
    await expect
      .poll(() => page.evaluate(() => window.__chatTrace))
      .toEqual({ traceId: "trace-1", feedback: "up" });
  });

  test("a 503 shows the offline line and a 429 shows the limit message", async ({ page }) => {
    let calls = 0;
    await installChat(page, {
      onChat(route) {
        calls += 1;
        if (calls === 1) {
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              ok: false,
              reason: "offline",
              message: `Chat is offline right now. Book a free call here → ${evaluationCall}`,
            }),
          });
        }
        return route.fulfill({
          status: 429,
          contentType: "application/json",
          body: JSON.stringify({
            ok: false,
            reason: "rate_limited",
            message: "You're sending messages quickly. Try again in a minute.",
          }),
        });
      },
    });

    await openChat(page);
    await watchChatEvents(page);
    const input = page.locator("#chat-input");
    await input.fill("Hello");
    await input.press("Enter");
    const offline = page.locator(".chat-offline");
    await expect(offline).toHaveText("Chat is offline right now. Book a free call here →");
    await expect(offline.getByRole("link")).toHaveAttribute("href", evaluationCall);
    await clickWithoutLeaving(offline.getByRole("link"));
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__chatEvents.filter((event) => event.name === "discovery_call_clicked"),
        ),
      )
      .toEqual([{ name: "discovery_call_clicked", properties: { placement: "chat" } }]);

    await input.fill("Hello again");
    await input.press("Enter");
    await expect(page.locator(".chat-status-line")).toHaveText(
      "You're sending messages quickly. Try again in a minute.",
    );
  });

  test("a failed verification retries once with a new token", async ({ page }) => {
    const posted = [];
    await installChat(page, {
      onChat(route) {
        posted.push(route.request().postDataJSON());
        if (posted.length === 1) {
          return route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({
              ok: false,
              reason: "verification_failed",
              message: "We could not verify this chat session.",
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse([
            { type: "delta", text: "OK" },
            { type: "done", trace_id: "trace-2", session_token: "sess-2", crisis: false },
          ]),
        });
      },
    });

    await openChat(page);
    await page.locator("#chat-input").fill("Hi");
    await page.locator("#chat-input").press("Enter");
    await expect(page.locator(".chat-answer")).toHaveText("OK");
    expect(posted).toHaveLength(2);
    expect(posted[0].turnstile_token).toBe("test-token");
    expect(posted[1].turnstile_token).toBe("test-token-1");
    expect(posted[1].session_token).toBeUndefined();
    await expect.poll(() => page.evaluate(() => window.__turnstile.resets)).toBe(1);
  });

  test("chat replies show bold, lists, and paragraphs as readable text, and never as raw HTML", async ({ page }) => {
    await installChat(page, {
      onChat: (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse([
            {
              type: "delta",
              text: "PRT is **pain education**.\n\n- First point\n- Second point\n\n1. Step one\n2. Step two\n\n<img src=x onerror=alert(1)>",
            },
            { type: "done", trace_id: "trace-md", session_token: "sess-md", crisis: false },
          ]),
        }),
    });
    await openChat(page);
    await page.locator("#chat-input").fill("What is PRT?");
    await page.locator("#chat-input").press("Enter");
    const answer = page.locator(".chat-answer");
    await expect(answer.locator("strong")).toHaveText("pain education");
    await expect(answer.locator("ul > li")).toHaveText(["First point", "Second point"]);
    await expect(answer.locator("ol > li")).toHaveText(["Step one", "Step two"]);
    await expect(answer).not.toContainText("**");
    await expect(answer.locator("img")).toHaveCount(0);
    await expect(answer).toContainText("<img src=x onerror=alert(1)>");
  });

  test("bare addresses in a reply become links, and only for this site and the booking page", async ({ page }) => {
    await installChat(page, {
      onChat: (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse([
            {
              type: "delta",
              text: `You can book it here ${evaluationCall}.\n\nGuide: https://excelsior-prt.com/files/5-minute-somatic-tracking-reset.pdf, then see https://evil.example/x and (https://excelsior-prt.com/).`,
            },
            { type: "done", trace_id: "trace-links", session_token: "sess-links", crisis: false },
          ]),
        }),
    });
    await openChat(page);
    await page.locator("#chat-input").fill("Links?");
    await page.locator("#chat-input").press("Enter");
    const answer = page.locator(".chat-answer");
    const links = answer.getByRole("link");
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toHaveAttribute("href", evaluationCall);
    await expect(links.nth(0)).toHaveText(evaluationCall);
    await expect(links.nth(1)).toHaveAttribute("href", "https://excelsior-prt.com/files/5-minute-somatic-tracking-reset.pdf");
    await expect(links.nth(2)).toHaveAttribute("href", "https://excelsior-prt.com/");
    await expect(links.nth(0)).toHaveAttribute("target", "_blank");
    await expect(links.nth(0)).toHaveAttribute("rel", /noopener/);
    await expect(answer).toContainText("https://evil.example/x");
    await expect(answer.locator('a[href*="evil"]')).toHaveCount(0);
    await expect(answer).toContainText("here https://calendar.app.google/LhusgHxA3a143yUF6.");
  });

  test("a long reply is trimmed to 1000 characters in history, and a Worker error shows a booking link", async ({ page }) => {
    const posted = [];
    await installChat(page, {
      onChat: (route) => {
        posted.push(route.request().postDataJSON());
        if (posted.length === 3) {
          return route.fulfill({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({
              ok: false,
              reason: "invalid",
              message: `That message could not be sent. Check it and try again, or book a free call here → ${evaluationCall}`,
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse([
            { type: "delta", text: "x".repeat(1500) },
            { type: "done", trace_id: "trace-long", session_token: "sess-long", crisis: false },
          ]),
        });
      },
    });
    await openChat(page);
    const input = page.locator("#chat-input");
    await input.fill("First");
    await input.press("Enter");
    await expect(page.locator(".chat-answer")).toHaveCount(1);
    await expect(page.locator(".chat-typing")).toBeHidden();
    await input.fill("Second");
    await input.press("Enter");
    await expect(page.locator(".chat-answer")).toHaveCount(2);
    await expect(page.locator(".chat-typing")).toBeHidden();
    expect(posted[1].messages.map((m) => m.content.length)).toEqual([5, 1000, 6]);

    await input.fill("Third");
    await input.press("Enter");
    const line = page.locator(".chat-status-line");
    await expect(line).toContainText("That message could not be sent.");
    await expect(line).not.toContainText("https://");
    await expect(line.getByRole("link", { name: /book a free call here/i })).toHaveAttribute("href", evaluationCall);
    await expect(page.locator(".chat-typing")).toBeHidden();

    await input.fill("Fourth");
    await input.press("Enter");
    await expect(page.locator(".chat-answer")).toHaveCount(3);
    // The unanswered "Third" is not sent again.
    expect(posted[3].messages.map((m) => m.content.length)).toEqual([5, 1000, 6, 1000, 6]);
  });

  test("a long reply grows the panel upward and keeps the question box on screen", async ({ page }) => {
    await installChat(page, {
      onChat: (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: sse([
            { type: "delta", text: Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} about chronic pain.`).join("\n\n") },
            { type: "done", trace_id: "trace-tall", session_token: "sess-tall", crisis: false },
          ]),
        }),
    });
    await openChat(page);
    const panel = page.locator("#chat-panel");
    const before = await panel.evaluate((el) => el.getBoundingClientRect().height);
    await page.locator("#chat-input").fill("Tell me more");
    await page.locator("#chat-input").press("Enter");
    await expect(page.locator(".chat-answer")).toContainText("Paragraph 40");
    const box = await panel.boundingBox();
    const viewport = page.viewportSize();
    expect(box.height).toBeGreaterThan(before);
    expect(Math.abs(box.height - (viewport.height - 36))).toBeLessThan(8);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
    await expect(page.locator("#chat-input")).toBeInViewport();
    const scrolls = await page.locator(".chat-log").evaluate((el) => el.scrollHeight > el.clientHeight + 8);
    expect(scrolls).toBe(true);
  });

  test("a Turnstile script that never loads ends in the failure line, not a stuck typing state", async ({ page }) => {
    await page.unroute(turnstileRoute);
    await page.route(turnstileRoute, () => {});
    await page.clock.install();
    await openChat(page);
    await page.locator("#chat-input").fill("Hi");
    await page.locator("#chat-input").press("Enter");
    await expect(page.locator(".chat-typing")).toBeVisible();
    await page.clock.fastForward(11000);
    await expect(page.locator(".chat-offline")).toContainText("Could not send that message.");
    await expect(page.locator(".chat-typing")).toBeHidden();
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  test("by default chat uses the live Worker and the real Turnstile key", async ({ page }) => {
    const hosts = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/v1/")) hosts.push(url.origin);
    });
    await openChat(page);
    await page.locator("#chat-input").fill("Hi");
    await page.locator("#chat-input").press("Enter");
    await expect(page.locator(".chat-answer")).toHaveText("Hello");
    const key = await page.evaluate(() => window.__turnstile.options.sitekey);
    expect(key).toMatch(/^0x4/);
    expect(new Set(hosts)).toEqual(new Set([chatEndpoint]));
  });

  test("the local switch sends chat to a Worker on this machine", async ({ page }) => {
    const local = "http://127.0.0.1:8787";
    const posted = [];
    const liveRequests = [];
    page.on("request", (request) => {
      if (request.url().startsWith(chatEndpoint)) liveRequests.push(request.url());
    });
    await page.addInitScript(() => localStorage.setItem("excelsior-chat-local", "1"));
    await page.route(`${local}/**`, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/v1/status") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ enabled: true }),
        });
      }
      posted.push(route.request().postDataJSON());
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sse([
          { type: "delta", text: "Local hello" },
          { type: "done", trace_id: "trace-local", session_token: "sess-local", crisis: false },
        ]),
      });
    });

    await openChat(page);
    await page.locator("#chat-input").fill("Hi");
    await page.locator("#chat-input").press("Enter");
    await expect(page.locator(".chat-answer")).toHaveText("Local hello");
    expect(posted).toHaveLength(1);
    expect(posted[0].turnstile_token).toBe("test-token");
    const key = await page.evaluate(() => window.__turnstile.options.sitekey);
    expect(key).toBe("1x00000000000000000000AA");
    expect(liveRequests).toEqual([]);
  });

  test("a network failure shows the booking link", async ({ page }) => {
    await installChat(page, { onChat: (route) => route.abort() });
    await openChat(page);
    await page.locator("#chat-input").fill("Hi");
    await page.locator("#chat-input").press("Enter");
    const failed = page.locator(".chat-offline");
    await expect(failed).toContainText("Could not send that message.");
    await expect(failed.getByRole("link")).toHaveAttribute("href", evaluationCall);
  });
});

test.describe("chat on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await installTurnstile(page);
    await installChat(page);
  });

  test("the open panel does not scroll sideways", async ({ page }) => {
    await openChat(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    const panel = await page.locator("#chat-panel").boundingBox();
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(390);
    const faceBox = await page.locator(".chat-portrait").boundingBox();
    const titleBox = await page.locator("#chat-title").boundingBox();
    expect(faceBox.x).toBeGreaterThan(titleBox.x + titleBox.width - 1);
    expect(faceBox.x + faceBox.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
  });

  test("the intro bubble hides after the first question", async ({ page }) => {
    await openChat(page);
    const disclaimer = page.locator(".chat-disclaimer");
    await expect(disclaimer).toBeVisible();
    const gap = async () => {
      const panel = await page.locator("#chat-panel").boundingBox();
      const log = await page.locator(".chat-log").boundingBox();
      return log.y - panel.y;
    };
    const before = await gap();

    await page.locator("#chat-input").fill("Can PRT help?");
    await page.locator("#chat-input").press("Enter");
    await expect(disclaimer).toBeHidden();
    await expect(page.locator("#chat-title")).toBeVisible();
    await expect(page.locator(".chat-portrait")).toBeVisible();

    // The messages start right under the title row, so the bubble's height is given back.
    expect(await gap()).toBeLessThan(before - 40);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("the open panel has no serious access issues", async ({ page }) => {
    await openChat(page);
    const results = await new AxeBuilder({ page }).include("#chat-panel").analyze();
    const blocking = seriousViolations(results);
    expect(blocking, formatViolations(blocking)).toEqual([]);
  });
});
