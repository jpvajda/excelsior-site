import { chatConfig } from "./chat.js";
import { ChatOffline, ChatPanel, ChatSendFailed } from "./chat-panel.js";

export { ChatPanel };
import { trackChatFeedback, trackChatMessageSent, trackChatOpened } from "./tracking.js";

const turnstileSrc = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let turnstileLoader = null;

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileLoader) return turnstileLoader;
  turnstileLoader = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = turnstileSrc;
    script.async = true;
    const timer = window.setTimeout(() => {
      turnstileLoader = null;
      reject(new Error("Turnstile load timed out"));
    }, 10000);
    script.onload = () => {
      window.clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      turnstileLoader = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.append(script);
  });
  return turnstileLoader;
}

function posthogIds() {
  const posthog = window.posthog;
  if (!posthog) return {};
  const distinct = typeof posthog.get_distinct_id === "function" ? String(posthog.get_distinct_id() || "") : "";
  const session = typeof posthog.get_session_id === "function" ? String(posthog.get_session_id() || "") : "";
  return {
    ...(distinct && !distinct.includes("@") ? { posthog_distinct_id: distinct } : {}),
    ...(session && !session.includes("@") ? { posthog_session_id: session } : {}),
  };
}

function allowedHost(url) {
  try {
    const host = new URL(url).hostname;
    return host === "excelsior-prt.com" || host === "calendar.app.google";
  } catch {
    return false;
  }
}

// Safe rendering for model text. Only paragraphs, bullet and numbered lists, **bold**,
// and links to this site or the booking page become elements. Everything else is text.
function renderInline(parent, text) {
  const pattern =
    /\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>"']+)/g;
  let last = 0;
  const addLink = (href, label) => {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    parent.append(link);
  };
  for (const match of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(last, match.index)));
    last = match.index + match[0].length;
    if (match[1] !== undefined) {
      const strong = document.createElement("strong");
      strong.textContent = match[1];
      parent.append(strong);
    } else if (match[3] !== undefined) {
      if (allowedHost(match[3])) addLink(match[3], match[2]);
      else parent.append(document.createTextNode(match[0]));
    } else {
      // A bare address. Leave sentence punctuation outside the link.
      const url = match[4].replace(/[.,;:!?)\]]+$/, "");
      const rest = match[4].slice(url.length);
      if (allowedHost(url)) {
        addLink(url, url);
        if (rest) parent.append(document.createTextNode(rest));
      } else {
        parent.append(document.createTextNode(match[0]));
      }
    }
  }
  parent.append(document.createTextNode(text.slice(last)));
}

function renderRich(element, text) {
  element.replaceChildren();
  let list = null;
  let paragraph = null;
  const flush = () => {
    list = null;
    paragraph = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const item = line.match(/^(?:([-*•])|(\d+)[.)])\s+(.*)$/);
    if (item) {
      const kind = item[1] ? "ul" : "ol";
      if (!list || list.tagName.toLowerCase() !== kind) {
        list = document.createElement(kind);
        element.append(list);
      }
      paragraph = null;
      const li = document.createElement("li");
      renderInline(li, item[3]);
      list.append(li);
      continue;
    }
    list = null;
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (!paragraph || heading) {
      paragraph = document.createElement("p");
      element.append(paragraph);
    } else {
      paragraph.append(document.createTextNode(" "));
    }
    if (heading) {
      const strong = document.createElement("strong");
      renderInline(strong, heading[1]);
      paragraph.append(strong);
      paragraph = null;
    } else {
      renderInline(paragraph, line);
    }
  }
}

function appendMarkup(parent, html) {
  const holder = document.createElement("div");
  holder.innerHTML = html.trim();
  parent.append(holder.firstElementChild);
}

function appendTextLine(parent, text) {
  const line = document.createElement("p");
  line.className = "chat-status-line";
  // Worker messages end with "book a free call here → URL". Show that as a link.
  renderInline(line, text.replace(/(book a free call here\s*→)\s*(https?:\/\/\S+)/i, "[$1]($2)"));
  parent.append(line);
}

const keyboardCoverMin = 150;
const keyboardLevels = ["open", "tight", "squeeze"];

// Where the panel goes while the on-screen keyboard is open. iPhone browsers keep
// the layout viewport full height and pan the visible area inside it, so the panel
// follows visualViewport. layoutHeight is documentElement.clientHeight, because
// window.innerHeight follows the keyboard in some iPhone browsers and not in others.
// A gap under 150px is a toolbar or a zoom, and the CSS placement stays.
export function chatViewportBox({ layoutHeight, offsetTop, height, narrow }) {
  if (layoutHeight - height < keyboardCoverMin) return null;
  if (narrow) return { top: Math.round(offsetTop), height: Math.round(height) };
  return {
    bottom: Math.max(12, Math.round(layoutHeight - offsetTop - height + 12)),
    maxHeight: Math.max(0, Math.round(height - 36)),
  };
}

export function bindChatPanel(root, launcher) {
  const log = root.querySelector("[data-chat-log]");
  const disclaimer = root.querySelector(".chat-disclaimer");
  const form = root.querySelector("[data-chat-form]");
  const input = form.querySelector("textarea");
  const send = form.querySelector(".chat-send");
  const typing = root.querySelector("[data-chat-typing]");
  const turnstileBox = root.querySelector("[data-chat-turnstile]");
  const messages = [];
  let sessionToken = "";
  let turnstileToken = "";
  let turnstileWidget = null;
  let tokenWaiters = [];
  let turn = 0;
  let busy = false;

  function deliverToken(token) {
    turnstileToken = token;
    const waiters = tokenWaiters;
    tokenWaiters = [];
    waiters.forEach((waiter) => waiter(token));
  }

  function takeToken() {
    if (turnstileToken) return Promise.resolve(turnstileToken);
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        tokenWaiters = tokenWaiters.filter((waiter) => waiter !== finish);
        reject(new Error("Turnstile token timed out"));
      }, 8000);
      const finish = (token) => {
        window.clearTimeout(timer);
        resolve(token);
      };
      tokenWaiters.push(finish);
    });
  }

  async function ensureWidget() {
    await loadTurnstile();
    if (turnstileWidget !== null) return;
    turnstileWidget = window.turnstile.render(turnstileBox, {
      sitekey: chatConfig().siteKey,
      appearance: "interaction-only",
      callback: deliverToken,
      "error-callback": () => {
        turnstileToken = "";
      },
      "expired-callback": () => {
        turnstileToken = "";
      },
    });
  }

  function freshToken() {
    turnstileToken = "";
    const pending = takeToken();
    window.turnstile.reset(turnstileWidget);
    return pending;
  }

  function requestBody(token, forceTurnstile) {
    const body = {
      // Keep every replayed message under 1000 characters. That is safe for any Worker version,
      // including one that still applies the visitor limit to assistant replies.
      messages: messages.map(({ role, content }) => ({ role, content: content.slice(0, 1000) })),
      ...posthogIds(),
    };
    if (!forceTurnstile && sessionToken) body.session_token = sessionToken;
    else body.turnstile_token = token;
    return body;
  }

  let requestSignal;

  async function postChat(body) {
    return fetch(`${chatConfig().endpoint}/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: requestSignal,
    });
  }

  function showFailure() {
    appendMarkup(log, ChatSendFailed());
  }

  async function readStream(response) {
    const answer = document.createElement("div");
    answer.className = "chat-answer";
    let text = "";
    let started = false;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const emit = (block) => {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (!data) return;
      const event = JSON.parse(data);
      if (event.type === "delta") {
        text += event.text || "";
        if (!started) {
          log.append(answer);
          started = true;
        }
        renderRich(answer, text);
        log.scrollTop = log.scrollHeight;
      } else if (event.type === "done") {
        if (typeof event.session_token === "string" && event.session_token) {
          sessionToken = event.session_token;
        }
        if (text) messages.push({ role: "assistant", content: text });
        if (event.trace_id) addFeedback(event.trace_id);
        log.scrollTop = log.scrollHeight;
      } else if (event.type === "error") {
        appendTextLine(log, event.message || "Something went wrong. Try again.");
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) emit(block);
      if (done) break;
    }
    if (buffer.trim()) emit(buffer);
  }

  function addFeedback(traceId) {
    const row = document.createElement("div");
    row.className = "chat-feedback";
    for (const [rating, label, file] of [
      ["up", "Thumbs up", "thumbs_up.png"],
      ["down", "Thumbs down", "thumbs_down.png"],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chat-feedback-button";
      button.setAttribute("aria-label", label);
      const icon = document.createElement("img");
      // Absolute path because the panel is injected on every page.
      icon.src = `/images/${file}`;
      icon.alt = "";
      button.append(icon);
      button.addEventListener("click", () => {
        trackChatFeedback(traceId, rating);
        row.querySelectorAll("button").forEach((item) => {
          item.disabled = true;
        });
      });
      row.append(button);
    }
    log.append(row);
  }

  async function handleResponse(response, allowRetry) {
    if (response.status === 403 && allowRetry) {
      const body = await response.json().catch(() => ({}));
      if (body.reason === "verification_failed") {
        sessionToken = "";
        const token = await freshToken();
        const retry = await postChat(requestBody(token, true));
        await handleResponse(retry, false);
        return;
      }
      appendTextLine(log, body.message || "We could not verify this chat session.");
      return;
    }

    if (response.status === 503) {
      appendMarkup(log, ChatOffline());
      return;
    }

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (body.message) appendTextLine(log, body.message);
      else showFailure();
      return;
    }

    await readStream(response);
  }

  let placedBox = "null";
  let followUntil = 0;
  let followFrame = 0;

  function currentBox() {
    const viewport = window.visualViewport;
    if (root.hidden || !viewport) return null;
    return chatViewportBox({
      layoutHeight: document.documentElement.clientHeight,
      offsetTop: viewport.offsetTop,
      height: viewport.height,
      narrow: window.matchMedia("(max-width: 719px)").matches,
    });
  }

  function placePanel() {
    const box = currentBox();
    const key = JSON.stringify(box);
    if (key === placedBox) return;
    const opening = placedBox === "null";
    placedBox = key;
    root.style.top = box && "top" in box ? `${box.top}px` : "";
    root.style.height = box && "height" in box ? `${box.height}px` : "";
    root.style.bottom = !box ? "" : "top" in box ? "auto" : `${box.bottom}px`;
    root.style.maxHeight = !box ? "" : "top" in box ? "none" : `${box.maxHeight}px`;
    if (!box) {
      delete root.dataset.keyboard;
      return;
    }
    // Small phones step down to a tighter layout until nothing is cut off.
    for (const level of keyboardLevels) {
      root.dataset.keyboard = level;
      if (root.scrollHeight <= root.clientHeight + 1) break;
    }
    if (opening) log.scrollTop = log.scrollHeight;
  }

  // iPhone browsers move the visible area in steps while the keyboard opens and
  // closes, and some skip the final event, so keep checking for a moment.
  function followViewport() {
    followUntil = performance.now() + 800;
    placePanel();
    if (followFrame) return;
    const step = () => {
      placePanel();
      followFrame = performance.now() < followUntil ? window.requestAnimationFrame(step) : 0;
    };
    followFrame = window.requestAnimationFrame(step);
  }

  function openPanel() {
    root.hidden = false;
    launcher.setAttribute("aria-expanded", "true");
    trackChatOpened();
    input.focus();
    followViewport();
  }

  function closePanel() {
    root.hidden = true;
    placePanel();
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  }

  root.querySelector("[data-chat-close]").addEventListener("click", closePanel);
  launcher.addEventListener("click", () => {
    if (launcher.getAttribute("aria-expanded") === "true") closePanel();
    else openPanel();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && launcher.getAttribute("aria-expanded") === "true") {
      event.preventDefault();
      closePanel();
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!busy) form.requestSubmit();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const content = input.value.trim();
    if (!content) return;

    busy = true;
    send.disabled = true;
    disclaimer.hidden = true;
    typing.hidden = false;
    input.value = "";
    turn += 1;
    trackChatMessageSent(turn);
    messages.push({ role: "user", content });

    const userLine = document.createElement("p");
    userLine.className = "chat-user";
    userLine.textContent = content;
    log.append(userLine);
    log.scrollTop = log.scrollHeight;

    // One request never hangs the panel. After 60 seconds it stops and shows the failure line.
    const controller = new AbortController();
    requestSignal = controller.signal;
    const giveUp = window.setTimeout(() => controller.abort(), 60000);

    try {
      await ensureWidget();
      const token = await takeToken();
      const response = await postChat(requestBody(token, false));
      await handleResponse(response, true);
    } catch {
      showFailure();
    } finally {
      window.clearTimeout(giveUp);
      // A question that got no answer is not kept, so the next send starts clean.
      if (messages[messages.length - 1]?.role === "user") messages.pop();
      busy = false;
      send.disabled = false;
      typing.hidden = true;
    }
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", followViewport);
    window.visualViewport.addEventListener("scroll", followViewport);
  }
  window.addEventListener("resize", followViewport);
  input.addEventListener("focus", followViewport);
  input.addEventListener("blur", followViewport);

  ensureWidget().catch(() => {});
  openPanel();
}
