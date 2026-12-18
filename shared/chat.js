export const chatEndpoint = "https://excelsior-chat.john-vajda.workers.dev";

export const TURNSTILE_SITE_KEY = "0x4AAAAAAG0u-CP7B8yOrweF";

// Local switch. On 127.0.0.1 or localhost only, run
// localStorage.setItem("excelsior-chat-local", "1") and reload. The widget then
// talks to a Worker started with `pnpm wrangler dev --env dev` and uses
// Cloudflare's public always-pass Turnstile test site key. Production
// hostnames ignore the switch. See "Chat" in AGENTS.md.
export const localChatEndpoint = "http://127.0.0.1:8787";
const localTurnstileTestKey = "1x00000000000000000000AA";
const localSwitchKey = "excelsior-chat-local";

function isLocalHost() {
  return location.hostname === "127.0.0.1" || location.hostname === "localhost";
}

function localSwitchOn() {
  if (!isLocalHost()) return false;
  try {
    return localStorage.getItem(localSwitchKey) === "1";
  } catch {
    return false;
  }
}

export function chatConfig() {
  if (localSwitchOn()) {
    return {
      endpoint: localChatEndpoint,
      siteKey: localTurnstileTestKey,
      statusKey: "excelsior-chat-status-local",
    };
  }
  return {
    endpoint: chatEndpoint,
    siteKey: TURNSTILE_SITE_KEY,
    statusKey: "excelsior-chat-status",
  };
}

const statusTtl = 5 * 60 * 1000;

function readStatus() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(chatConfig().statusKey) || "null");
    if (!parsed || typeof parsed.enabled !== "boolean" || typeof parsed.at !== "number") return null;
    if (Date.now() - parsed.at > statusTtl) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStatus(enabled) {
  try {
    sessionStorage.setItem(chatConfig().statusKey, JSON.stringify({ enabled, at: Date.now() }));
  } catch {
    // Private mode can reject storage. The launcher still follows this response.
  }
}

function showLauncher(launcher) {
  launcher.dataset.chatStatus = "on";
  launcher.hidden = false;
}

function hideLauncher(launcher, status) {
  launcher.dataset.chatStatus = status;
  launcher.hidden = true;
}

async function checkStatus(launcher) {
  const cached = readStatus();
  if (cached) {
    if (cached.enabled) showLauncher(launcher);
    else hideLauncher(launcher, "off");
    return;
  }

  try {
    const response = await fetch(`${chatConfig().endpoint}/v1/status`);
    if (!response.ok) {
      hideLauncher(launcher, "error");
      return;
    }
    const body = await response.json();
    const enabled = body.enabled === true;
    writeStatus(enabled);
    if (enabled) showLauncher(launcher);
    else hideLauncher(launcher, "off");
  } catch {
    hideLauncher(launcher, "error");
  }
}

export function bindChat() {
  const launcher = document.querySelector("[data-chat-launcher]");
  if (!launcher || launcher.dataset.chatBound === "true") return;
  launcher.dataset.chatBound = "true";

  let panelPromise = null;
  launcher.addEventListener("click", () => {
    if (panelPromise) return;
    panelPromise = import("./chat-session.js")
      .then(({ ChatPanel, bindChatPanel }) => {
        const holder = document.createElement("div");
        holder.innerHTML = ChatPanel().trim();
        const panel = holder.firstElementChild;
        document.body.append(panel);
        bindChatPanel(panel, launcher);
      })
      .catch(() => {
        panelPromise = null;
      });
  });

  const run = () => checkStatus(launcher);
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 1500);
  }
}
