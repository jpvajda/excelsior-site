const bookingUrl = "https://calendar.app.google/LhusgHxA3a143yUF6";
const portraitSrc = new URL("../images/purdy_face.png", import.meta.url).href;

const disclaimer =
  "Hi, I'm an AI Assistant named Purdy. This chat is for education only and doesn't replace medical care. Please don't share your name, contact details, or private health information.";

function bookingLink(label) {
  return `<a href="${bookingUrl}" target="_blank" rel="noopener noreferrer" data-evaluation-call="chat">${label}</a>`;
}

export function ChatPanel() {
  return `<section id="chat-panel" class="chat-panel" role="dialog" aria-modal="true" aria-labelledby="chat-title" hidden>
  <button class="chat-close" type="button" data-chat-close aria-label="Close chat">
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M5 5l14 14M19 5L5 19" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="square"/></svg>
  </button>
  <div class="chat-head">
    <h2 id="chat-title" class="chat-title">Ask Purdy</h2>
    <img class="chat-portrait" src="${portraitSrc}" alt="Purdy" width="1254" height="1254">
  </div>
  <p class="chat-disclaimer">${disclaimer}</p>
  <div class="chat-log" role="log" aria-live="polite" aria-label="Chat messages" tabindex="0" data-chat-log></div>
  <p class="chat-typing" data-chat-typing hidden>Typing…</p>
  <form class="chat-form" data-chat-form>
    <label class="chat-label" for="chat-input">Your question</label>
    <div class="chat-field">
      <textarea id="chat-input" name="message" maxlength="1000" rows="2" placeholder="Ask me anything…"></textarea>
      <button class="chat-send" type="submit" aria-label="Send">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M4 12h15M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="square"/></svg>
      </button>
    </div>
  </form>
  <div class="chat-turnstile" data-chat-turnstile aria-hidden="true"></div>
</section>`;
}

export function ChatOffline() {
  return `<p class="chat-offline">Chat is offline right now. ${bookingLink("Book a free call here →")}</p>`;
}

export function ChatSendFailed() {
  return `<p class="chat-offline">Could not send that message. ${bookingLink("Book a free call here →")}</p>`;
}
