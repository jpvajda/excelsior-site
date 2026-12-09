import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync, inflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { newsletterEndpoint } from "../shared/newsletter.js";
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
  "Questions",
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
  ).toEqual(["footer.js", "form-error.js", "header.js", "menu.js", "newsletter.js", "posthog.js", "promo-banner.js", "tracing.js", "tracking.js"]);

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
