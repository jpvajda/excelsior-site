# Excelsior LLC

Marketing site for Excelsior LLC. The owner is a Pain Reprocessing Therapy (PRT) coach. A visitor should understand the offer and take one next step toward coaching.

## Stack

- Static files at the repo root. GitHub Pages deploys from branch `main`, folder `/` (root).
- Each section is a JavaScript module that returns its markup as a string. Each page has one `page.js` that stacks its sections into `#app`. The HTML file only loads that script. See File layout.
- To view locally, run `python3 serve.py` and open http://127.0.0.1:3000. http://localhost:3000 is the same server with a different browser origin. See Newsletter. Do not use `python3 -m http.server`. That command shows Python's own error page for a bad address. Do not open `index.html` as a file. The browser blocks the modules from a `file://` address.
- One CSS file at `css/style.css`.
- No app framework or database. Vanilla JS, HTML, and CSS only. GitHub Pages publishes the static files. The footer signup Worker and the checkout Worker are separate deploys. See Newsletter and Checkout. There is no full-site build. Blog posts are the exception: markdown in `content/blog/` is compiled with `pnpm build:blog` (or `node scripts/build-blog.mjs`) into static pages under `pages/blog/`. Commit both the markdown and the generated files. See Blog.
- `pnpm install` installs Playwright and Wrangler from `package.json`. The `wrangler` script runs Wrangler in the folder where you invoked it. Deploy with `pnpm wrangler deploy` from `worker/`, from `checkout/`, or from a future Worker folder. Do not use `npx wrangler` or `pnpm exec wrangler`. Do not run it from the repo root: Wrangler offers a new static Worker named `excelsior-site`. Decline that. Keep `pnpm.onlyBuiltDependencies` for `esbuild` and `workerd`. Without those build scripts, Wrangler cannot bundle a Worker.
- Relative URLs, so the site works as a project site and on a custom domain.
- Keep `.nojekyll` so Pages does not run Jekyll.
- Do not push or deploy unless asked. That includes `pnpm wrangler deploy`.

## File layout

```
index.html                  home page HTML. Must stay in root so "/" works. Loads pages/home/page.js
404.html                    missing-path page. Stays in root because GitHub Pages looks for it there
serve.py                    local server. Serves 404.html with status 404 for a bad address
pages/                      one folder per page. Everything for a page lives in its folder
  home/
    page.js                 entry script. Stacks the sections into #app, then binds behavior
    hero.js, options.js ... one file per section. Each exports one function that returns markup
  my-story/
    index.html              served at /pages/my-story/. Loads page.js
    page.js                 entry script
    story.js                the page content
  blog/
    index.html              GENERATED list shell at /pages/blog/
    page.js, list.js        list page entry and markup (hand-maintained)
    posts-data.js           GENERATED post manifest
    <slug>/                 GENERATED post folder (index.html, page.js, body.js)
content/blog/               markdown source for blog posts (frontmatter + body)
scripts/build-blog.mjs      compiles content/blog/*.md into pages/blog/
scripts/blog-markdown.mjs   frontmatter + markdown helpers used by the builder and tests
shared/                     code used by two or more pages
  header.js, footer.js      markup
  menu.js                   mobile menu behavior
  newsletter.js             newsletter signup behavior
  posthog.js                PostHog visit snippet. Classic script, no export
  tracing.js                browser traceparent for signup and checkout
  tracking.js               PostHog click events
  chat-launcher.js          markup: the "Ask a question" button, appended in Footer()
  chat-panel.js             markup: the Ask Purdy panel and the offline lines
  chat.js                   behavior: status check, lazy import, local switch
  chat-session.js           behavior: Turnstile, streaming, safe links, feedback, keyboard
worker/                     Cloudflare Worker for the footer signup. Holds no API key. Deploy from this folder only
  index.js                  request handler
  wrangler.toml             Worker name, segment id, and allowed origins
checkout/                   Stripe Checkout Worker. Holds no API key. Deploy from this folder only
  index.js                  request handler
  wrangler.toml             Worker name, sandbox price ids, and allowed origins
css/style.css               the only stylesheet
images/                     every image the site shows
tests/                      Playwright checks
.github/workflows/notify-agent.yml
                            on a content push to main, tells excelsior-site-agent to sync knowledge
```

Words: a **page** is a folder in `pages/` with an address. A **section** is one markup file inside a page.

These stay in the repo root because GitHub Pages and tooling expect them there: `index.html`, `CNAME`, `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt`, `.nojekyll`, `package.json`, `pnpm-lock.yaml`, `playwright.config.js`.

Rules:

- Put page-specific files in that page's folder. Move a file to `shared/` only when a second page needs it.
- Every folder in `pages/` has a `page.js`. Every folder except `home/` also has an `index.html`. The home page HTML is the root `index.html`.
- Markup files export a function that returns a string and contain no event code. Behavior files export a `bind...` function and contain no markup.
- A `page.js` imports from its own folder and from `shared/`. Files in `shared/` never import from `pages/`. A page never imports from another page's folder.
- Do not put `.js`, `.css`, or image files in the repo root. `tests/site.spec.js` fails if you do.
- Name files in lowercase with hyphens, for example `who-its-for.js`. A page folder name is its URL segment and the key passed to `Header()`.

Gotcha: image and link paths in markup resolve against the page URL, not the file that holds the markup. On `/` write `images/x.png`. On `/pages/my-story/` write `../../images/x.png`. On `/pages/blog/<slug>/` write `../../../images/x.png`. `shared/header.js` takes the page key (`"my-story"` or `"blog/<slug>"`) and builds the right prefix via `assetPrefix`. Image filenames must match the committed name exactly, including case.

To add a section to a page:
1. Add `pages/<page>/<name>.js` exporting one function that returns the markup.
2. Import it in that page's `page.js` and place it in order.
3. Add the matching check to `tests/`.

To add a page (only when asked):
1. Copy `pages/my-story/` to `pages/<name>/`. Rename `story.js` and rewrite it as the new content.
2. In the new `index.html`, change the title, description, canonical URL, `og:url`, and the `url` in the JSON-LD. Keep `<script src="../../shared/posthog.js"></script>` and the `../../` paths. In `page.js`, import the new content and call `Header("<name>")`.
3. Add the link in `shared/header.js`, using `prefix` for the href, and add a `<loc>` for `https://excelsior-prt.com/pages/<name>/` to `sitemap.xml`.
4. In `tests/site.spec.js`, add the page to the `pages` list and add a test for what a visitor can do there. The folder check fails until you do.
5. If the page adds a control, send a PostHog event for it (see Instrumentation).
6. Add the page to `llms.txt` and a short plain-text section to `llms-full.txt`. See Findability.

## Offer and copy

- PRT coaching is the only offer. Do not add a second program.
- Approved location claim, use this sentence: "Based in Boulder, Colorado. Coaching by video anywhere." The My Story meta description says "coaching online" on purpose. Do not copy that wording into `llms.txt`, `llms-full.txt`, or the home page.
- Leave credentials off the site until asked. They will be added later. Do not invent a credential, a year, or a training name in the meantime.
- Do not invent pricing, biography, credentials, a city, results, statistics, or client names.
- Placeholder copy is Lorem Ipsum. Label each slot in the page or an HTML comment, for example `SLOT: hero subhead`.
- Contact email stays a placeholder until a real scheduler or email is given. The footer newsletter form posts to the Cloudflare Worker in `worker/`. See Newsletter.
- Footer line: © 2026 Excelsior LLC. All rights reserved.

## Page

One page. Sticky header. In-page links. Sections stay in this order:

1. Header. Corner-box mark: EXCELSIOR / LLC. Links: Options, The Process, Workshops, Blog, My Story, Free Evaluation Call. Blog goes to `/pages/blog/`. My Story goes to `/pages/my-story/`. On those pages, the other links return to the matching home section.
2. Hero. Wordmark “Excelsior”. Line: Pain Reprocessing Therapy & Somatic Coaching. Short subhead. No button in the hero.
3. Understanding Chronic Pain. Title, short intro, three icon cards.
4. Options. Three short caption boxes.
5. The Process. Five numbered panels and a red payoff panel. Three across on desktop, stacked on a phone.
6. Who it is for. One panel.
7. About the coach. Name slot, role “Pain Reprocessing Therapy Coach”, the Boulder sentence, bio, and a link to My Story.
8. Data. Four speech bubbles. Each holds a sourced NIH finding or quote and links to the NIH article. No fake client names.
9. Questions. FAQ caption boxes, including where coaching happens and whether it is remote.
10. Contact. Button “Book a call” links to the Google Calendar booking page and opens in a new tab. Email line stays a placeholder. No fake address.
11. Footer. “Excelsior LLC”, the copyright line, a newsletter signup, and the reading links.

One `h1` on the home page: Excelsior. The My Story page `h1` is My Story. Section titles are `h2`.

## Look

Before changing the visual design, study `images/inspiration-1.png`, `images/inspiration-2.png`, and `images/inspiration-3.png` if they are present. They are mood only. Do not use them on the page. Do not draw or name the characters, costumes, logos, or titles in those files. Do not add a Marvel, Stan Lee, or comics-publisher wordmark. “Excelsior” is the company name. Leave existing files in `images/` unchanged unless asked.

Use this graphic system:

- Condensed display headlines with a hard black offset shadow, for the wordmark and section titles only.
- Thick black panel borders and a small gutter.
- A corner box with a small stacked label.
- Flat comic yellow, red, and blue, plus black and white. Green as a spare accent.
- Halftone dots, and a burst or speed lines, in backgrounds only. Never behind body text.
- Speech bubbles for the data points. Caption boxes for steps, FAQ, and short facts.
- Body text on solid white or solid pale yellow.

Type: one display face for headlines, from a source that allows web use. One plain sans for body text. Body at least 18px. Line length about 65 characters. Paragraphs stay in the body face.

Desktop is a page of panels. Below 720px, panels stack in the same order, the header becomes a simple menu, and the wordmark scales down. No horizontal scroll.

Motion stays short. Honor `prefers-reduced-motion`.

## Access

- Use `header`, `nav`, `main`, `section`, and `footer`.
- Show a visible focus style on links and buttons.
- Text on solid panels meets WCAG AA. If yellow fails against black, darken the yellow or move the text into a solid caption box.
- The mobile menu works from the keyboard.

## Tests

When a new feature or element is added, add or update a check in `tests/` in the same change. Cover what a visitor can do: the control is present, it goes to the right place, and it still works on a phone when the layout changes. Run `pnpm test`. Do not add a screenshot test unless asked.

When files move or are renamed, update every import, `<script>`, `<link>`, image `src`, and `og:image` URL, then update the tests that name them. `tests/site.spec.js` checks the folder layout, that every folder in `pages/` is registered in the test and listed in `sitemap.xml`, that each page loads its script and stylesheet from the right place with no failed requests, that every image comes from `images/`, and that `llms.txt`, `llms-full.txt`, the JSON-LD, and the `<noscript>` text match the visible page. `tests/worker.spec.js` checks the signup Worker. See Newsletter.

## Findability

The home page is built in the browser. Agents that do not run JavaScript only see `index.html`: the title, meta description, JSON-LD, and `<noscript>` text. `llms.txt` and `llms-full.txt` are the plain-text copies for those agents. Visitors do not see them. Spec: https://llmstxt.org/

`llms.txt` is the short index. Keep this order: an H1 `# Excelsior LLC`, a blockquote summary (offer, the approved location sentence, booking), then H2 sections whose items are markdown links. The H1 text is checked by `tests/site.spec.js`. Markdown links may only point at `https://excelsior-prt.com/...` or the Google Calendar booking URL (`https://calendar.app.google/LhusgHxA3a143yUF6`). Any other markdown link fails the test. Put other URLs in the blockquote as plain text.

`llms-full.txt` is one file with the offer, who it is for, the process, the session options, the questions, and the bio. The August 2026 spec no longer requires this expanded file. Keep it. Blog markdown lives in `content/blog/` for authors and the build script; agents still use `llms.txt` / `llms-full.txt` plus each page’s `<noscript>` for facts without JavaScript. Link `llms-full.txt` from `llms.txt`. Do not delete it, and do not add `/.well-known/` agent files. GitHub Pages cannot set `Link` headers.

The `<noscript>` blocks, the JSON-LD, `llms.txt`, and `llms-full.txt` must state the same facts as the visible page. When the offer, location, process, session options, or questions change, update all four in the same change. The home JSON-LD `FAQPage` questions and answers must match the `#questions` caption text. The test `agents can read the offer without running scripts` fails when they drift. The test `llms-full.txt lists every question and price shown on the page` fails when a question or a price on the page is missing from `llms-full.txt`.

Diff check. After any change to copy, prices, or the offer, list the lines you changed and answer four questions in the final message, each pass or fail with one sentence:

1. Claims: does the diff promise a cure, eliminated pain, or a guaranteed result, or call coaching medical care? Quoting the NIH title or saying coaching is not a substitute for medical treatment passes.
2. New facts: does the diff add a price, credential, year, training name, city, statistic, or client name the owner did not give in the request?
3. One offer: does the diff add a second program, product, or paid lead magnet?
4. Same facts everywhere: is every changed fact also updated in the visible section, `<noscript>`, JSON-LD, `llms.txt`, and `llms-full.txt`? For a price change, is the matching Stripe Price ID in `checkout/wrangler.toml` still the right amount? Say so if it is not updated yet.

Any fail means the change is not done.

`robots.txt` stays `Allow: /` for `*` and for the named search and answer bots. Do not add `Disallow: /`. Keep the `Sitemap:` line.

## Instrumentation

PostHog records visits, clicks, logs, and exceptions. The visit snippet is `shared/posthog.js`. Leave `captureConsoleLogs` off. Exception autocapture is on for uncaught errors and unhandled rejections. `capture_console_errors` stays off. A signup or checkout failure also calls `posthog.captureException` with the reason and placement. The signup Worker sends an `$exception` when Resend fails or the Worker is misconfigured. The checkout Worker sends one when Stripe fails or returns no URL. Those Worker exceptions reach PostHog only after that Worker is deployed. Do not put an email, a card, or a Stripe session id on an exception. Browser logs use `posthog.captureLog` and the service name `excelsior-site`. A form error for `signup_failed`, `invalid_email`, or `checkout_failed` logs `form error shown` with `placement` and `reason`. Opening `/pages/paid/` logs `paid page opened`. Do not log an email, a card, or the Stripe session id. Worker logs are posted to `https://us.i.posthog.com/i/v1/logs` with `POSTHOG_PROJECT_TOKEN` and reach PostHog only after that Worker is deployed. The signup Worker logs `signup resend finished` (`status`, `duration_ms`) and `signup blocked` (`honeypot` or `rate_limited`). The checkout Worker logs `checkout session finished` (`plan`, and `created`, `no_url`, or `stripe_error`). A newsletter signup and a Buy also send a trace. The browser span is `newsletter signup` or `checkout`. The signup Worker continues it with `POST /signup` and `resend`. The checkout Worker continues it with `POST /checkout` and `stripe`. Traces reach PostHog only after that Worker is deployed. Do not put an email or a card on a span. `index.html` loads the snippet with `<script src="shared/posthog.js"></script>`. `404.html` loads it with `<script src="/shared/posthog.js"></script>` because that page is served at the missing address. Each `pages/<name>/index.html` loads it with `<script src="../../shared/posthog.js"></script>`. Do not add `defer`, `async`, or `type="module"`, and do not paste a second `posthog.init`. Click handlers live in `shared/tracking.js`. Do not add a second analytics tool, and do not write the project key, host account, or dashboard names into the repo docs.

When a new control is added, send a PostHog event for it in the same change. Booking links already share one event, `discovery_call_clicked`, with a `placement` property for where it was clicked. The header Blog link sends `blog_clicked` with `placement`. Follow that pattern: one event name, plus a property when the same action appears in more than one place. The newsletter form sends `newsletter_signup` with `placement` set to `footer` only after the signup is accepted. A plan buy sends `plan_checkout_started` with `plan` only after the checkout Worker accepts it. The same buy also records two application metrics after the checkout request finishes: counter `checkout.started` with `plan`, and histogram `checkout.request.duration` in milliseconds with `plan` and `status`. A form error sends `form_error_shown` with `placement` and `reason`, and dismissing it sends `form_error_dismissed` with the same properties. Cover the event in `tests/`.

## Newsletter

The footer form is on every page. Markup is in `shared/footer.js`. `shared/newsletter.js` posts the address. `pages/home/page.js` and `pages/my-story/page.js` call `bindNewsletter()`.

- The browser posts JSON `{ email, signup_hp }` to `newsletterEndpoint` in `shared/newsletter.js`: `https://excelsior-signup.john-vajda.workers.dev`. Keep the `john-vajda` subdomain. `https://excelsior-signup.workers.dev` does not serve this Worker.
- Deploy the Worker only when asked, from `worker/`: `pnpm wrangler deploy`. Do not use `npx wrangler` or `pnpm exec wrangler`. Editing `worker/` does not change the live Worker until this deploy. The static site still ships only when `main` is pushed.
- `RESEND_API_KEY` is set with `pnpm wrangler secret put RESEND_API_KEY` from `worker/`. It stays a Cloudflare secret. Do not put it in the repo, in `wrangler.toml`, or in a committed `worker/.dev.vars`. The key needs Full access. Resend only offers Full access or Sending access, and a Sending access key cannot create contacts. A copied Full access key can read contacts and send mail for the whole Resend account. No sending domain is required. Rotate the key in the Resend and Cloudflare dashboards if the Cloudflare account is shared or the key may have leaked.
- `SEGMENT_ID` in `wrangler.toml` is the Resend Newsletter segment. It is a plain var, not a secret.
- `ALLOWED_ORIGINS` is the exact `Origin` the browser sends. `http://127.0.0.1:3000` and `http://localhost:3000` are both local and both required. Those two origins are for local browser calls, and they are not caller authentication. A missing origin gets 403 with no CORS header, and the form says "Could not sign up. Try again." Restarting `serve.py` does not change the list.
- One address can sign up 10 times per minute, counted by `CF-Connecting-IP`. The 11th POST returns 429 and does not call Resend. A missing `SIGNUP_RATE_LIMITER` binding returns 500. A Resend failure log stores the status and a short error name. It does not store the address.
- The hidden field is `signup_hp`. If it is non-empty, the Worker returns success and does not call Resend. Do not name that field `company` or any other autofill name.
- A contact Resend already has is treated as success.
- `POSTHOG_PROJECT_TOKEN` in `wrangler.toml` is the same public project token as the browser snippet, not a secret. Each POST sends `signup.requests` with status `accepted`, `rate_limited`, `rejected`, `error`, or `honeypot`. A Resend call also sends histogram `signup.resend.duration` in milliseconds with status `ok`, `exists`, `error`, or `network`. The email is not a metric attribute. The send uses `ctx.waitUntil`, and a metrics failure does not change the signup response. These metrics reach PostHog only after the Worker is deployed.
- Observability in `wrangler.toml` uses `[observability.logs]` and `[observability.issues]`. `issue_detection` is not a valid key.
- Leave the `workers.dev` URL public. Do not put the Worker behind Cloudflare Access.
- `tests/site.spec.js` covers the form, the posted body, and `newsletter_signup`. `tests/worker.spec.js` checks `ALLOWED_ORIGINS`, that only `signup_hp` skips Resend, the per-address cap, that a Resend error log drops the address, that signup metrics omit the email, and that `pnpm wrangler` stays in the folder where it was run. Update both when those change.

## Checkout

Buying a session pack uses a second Worker in `checkout/`. The newsletter Worker stays as it is. Deploy this Worker only when asked, from `checkout/`: `pnpm wrangler deploy`. Do not use `npx wrangler` or `pnpm exec wrangler`.

- The browser posts JSON `{ plan, checkout_hp }` to `checkoutEndpoint` in `pages/home/checkout.js`. `plan` is `session`, `pack-6`, or `pack-12`. The Worker maps that name to a Stripe Price ID. A price or amount in the body is ignored. Stripe Checkout collects the email.
- The Starter card has no Buy button and the Worker has no starter plan. The coach gives the buyer a coupon code after the Evaluation Call. The buyer uses Pay-as-you-go, or enters the code on the Stripe page of a plan. Checkout shows a promotion code box (`allow_promotion_codes`). Coupons and promotion codes are made in Stripe, not in the repo.
- There is no webhook. The coach checks Payments in Stripe. Do not add a webhook, a refund, or an email send unless asked.
- `STRIPE_SECRET_KEY` is the only Worker secret. Do not put it in the repo or in `checkout/wrangler.toml`. The Price IDs in that file are the live prices. A test key cannot charge them. A Buy click on the local site charges a real card. The test card 4242 is declined.
- Sandbox testing steps are in `tests/stripe_testing.md`. That file is gitignored. Do not commit it, and do not put a coupon code in the repo.
- After payment, Stripe sends the buyer to `/pages/paid/`. That page is not in the header. Cancel returns to `/#options`. The thank-you page is not proof of payment.
- `tests/checkout.spec.js` covers the price lock, the promotion code box, that the starter has no checkout, and that a Stripe error log drops the address. `tests/site.spec.js` covers the buttons, `plan_checkout_started`, and the checkout metrics.

## Chat

The footer carries an "Ask a question" button that opens Ask Purdy, a chat about Pain Reprocessing Therapy coaching. It calls the `excelsior-chat` Worker. The Worker, prompt, knowledge, evals, and API contract live in the private repo `excelsior-site-agent`. Do not change the widget's request or SSE handling without checking `docs/api.md` there.

- The button is hidden until `GET /v1/status` returns `{ "enabled": true }`. If status fails or says off, it stays hidden. The result is cached in `sessionStorage` for 5 minutes. The panel code (`chat-session.js`) loads only on the first click.
- The PostHog flag `coaching-agent-enabled` is what turns it on. It is evaluated per distinct id: `excelsior-chat-production` for the live Worker, `excelsior-chat-dev` for a Worker on a developer machine, `excelsior-chat-ci` for evals. Turning on production is a public launch. Do it only when asked.
- `TURNSTILE_SITE_KEY` in `shared/chat.js` is public. The matching secret is a Worker secret and never goes in this repo. The real widget is registered for `excelsior-prt.com` only, so it cannot render on localhost.
- Model text is built with `textContent`. A link is rendered only for `excelsior-prt.com` and `calendar.app.google`.
- Never send message text to PostHog. Events are `coaching_agent_opened`, `coaching_agent_message_sent` (with `turn` only), and `coaching_agent_feedback` (with `$ai_trace_id` and `rating`). The booking link in the offline line sends `discovery_call_clicked` with placement `chat`.

### Try the chat locally

The default local page (`python3 serve.py`) talks to the live Worker. Its flag is off, so the button stays hidden. To test with real replies without touching production:

1. In PostHog, `coaching-agent-enabled` must match distinct id `excelsior-chat-dev`. It already does.
2. In `excelsior-site-agent`, start the dev Worker: `CLOUDFLARE_INCLUDE_PROCESS_ENV=true doppler run -- pnpm wrangler dev --env dev`. It listens on `http://127.0.0.1:8787`, uses Cloudflare's always-pass Turnstile test secret, and calls the real Anthropic API, so each message costs a little. The daily $2 cap still applies.
3. In this repo, run `python3 serve.py` and open http://127.0.0.1:3000.
4. In the browser console, run `localStorage.setItem("excelsior-chat-local", "1")`, then reload. The widget now uses `http://127.0.0.1:8787` and Cloudflare's public test site key `1x00000000000000000000AA`.
5. Turn it off with `localStorage.removeItem("excelsior-chat-local")`, then reload.

The switch works only on `127.0.0.1` and `localhost`. On excelsior-prt.com it does nothing. `tests/site.spec.js` covers both paths.

## Blog

The blog lives at `/pages/blog/`. The page heading is Blog. Posts are nested at `/pages/blog/<slug>/`. The blog is content about the PRT coaching offer, not a second program.

Source files are markdown in `content/blog/<slug>.md` with YAML frontmatter:

```md
---
title: Post title
date: YYYY-MM-DD
summary: One or two sentences for the list page.
---

Body uses ## / ###, paragraphs, lists, links, **bold**, *italic*, `code`, and blockquotes. No raw HTML.
```

After adding or editing a post:

1. Run `pnpm build:blog` (or `node scripts/build-blog.mjs`). That one command rewrites `pages/blog/posts-data.js`, `pages/blog/index.html`, each `pages/blog/<slug>/`, blog URLs in `sitemap.xml`, and the blog entries in `llms.txt` and `llms-full.txt`.
2. Commit the markdown and those generated files together.
3. Add or update a visitor test in `tests/` when list or post behavior changes in a way the existing checks do not cover.

Do not hand-edit generated `body.js`, post `index.html` / `page.js`, `posts-data.js`, or the blog lines in `llms.txt` / `llms-full.txt` — change the markdown and rebuild.

A push to `main` that changes `content/blog/` or `llms-full.txt` runs `.github/workflows/notify-agent.yml`. That workflow mints a one-hour token from the GitHub App `excelsior-site-agent-sync`, scoped to `excelsior-site-agent` with Contents write, and sends `site-content-updated`. The agent repo then opens a pull request to refresh the chat knowledge. `SYNC_APP_CLIENT_ID` and `SYNC_APP_PRIVATE_KEY` are GitHub Actions secrets on this repo. They are the same App credentials the agent repo uses. Do not put the private key in the repo, and do not create a personal access token for this dispatch. If either secret is empty, the workflow skips the dispatch. The App stays installed only on `excelsior-site-agent`.

## Scope

The home page stays one page. My Story is the story page, at `/pages/my-story/`. Blog is at `/pages/blog/`. `/pages/paid/` is the page Stripe returns to after a payment. It is not in the header. Do not add a shop, login, CMS, or other pages unless asked. When a page is asked for, follow the steps in File layout. Keep the README short: what the page is, how to open it locally, the GitHub Pages setting, and that PostHog is used for instrumentation. Keep the file layout in this file, not the README.
