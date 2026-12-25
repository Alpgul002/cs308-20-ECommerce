import { useEffect, useRef, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import ChatThread from "./ChatThread.jsx";
import { fetchJson } from "./api.js";
import { sendFile, sendText, useLatest, useServerEvents } from "./supportChat.js";

const BASE = "/api/support/chat";
// Remembers that this browser has a conversation, so visitors who never chat cost no request.
const FLAG = "orbit-support-chat";
const TOPICS = ["Where is my order?", "Cancel an order", "Returns and refunds", "Find my invoice", "Talk to an agent"];

function readFlag() {
  try { return window.localStorage.getItem(FLAG) === "1"; } catch { return false; }
}
function writeFlag(on) {
  try { on ? window.localStorage.setItem(FLAG, "1") : window.localStorage.removeItem(FLAG); } catch { /* Storage may be blocked. */ }
}

function statusText(chat) {
  switch (chat?.status) {
    case "waiting": return "Waiting for an agent…";
    case "active": return `${chat.agentName} is here`;
    case "closed": return "This chat has ended";
    default: return "Orbit bot · answers right away";
  }
}

// PDF item 13: live support from any page, for guests and signed-in customers. `user` is
// undefined until the shop knows who is signed in.
export default function SupportChat({ user }) {
  const [open, setOpen] = useState(false);
  const [chat, run, reset] = useLatest(null);
  const [loadError, setLoadError] = useState("");
  const [seen, setSeen] = useState(0);
  const input = useRef(null);
  const launcher = useRef(null);
  const wasOpen = useRef(false);
  const known = user !== undefined;
  const staff = Boolean(user) && user.role !== "customer";
  const live = chat && chat.status !== "closed";
  const messages = chat?.messages ?? [];
  const lastId = messages.at(-1)?.id ?? 0;

  const load = () => run(() => fetchJson(BASE).then((data) => data.chat))
    .then((next) => { writeFlag(Boolean(next && next.status !== "closed")); setLoadError(""); })
    .catch((error) => setLoadError(error.message));
  const send = async (request) => {
    await run(() => request().then((data) => data.chat));
    writeFlag(true);
  };

  // Signing in or out changes whose conversation this is.
  useEffect(() => {
    reset(null);
    setSeen(0);
    if (known && !staff && (open || readFlag())) load();
  }, [known, staff, user?.id]);
  useServerEvents(!staff && live ? `${BASE}/events?chat=${chat.id}` : null, load);

  useEffect(() => { if (open) setSeen(lastId); }, [open, lastId]);
  // On phones the button is hidden behind the open chat, so it can take the focus only afterwards.
  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!known || staff) return null;
  const unread = open ? 0 : messages.filter(({ id, sender }) => id > seen && sender !== "customer").length;

  const close = () => setOpen(false);

  async function endChat() {
    try {
      await run(() => fetchJson(`${BASE}/close`, { method: "POST" }).then((data) => data.chat));
      writeFlag(false);
    } catch (error) {
      setLoadError(error.message);
    }
  }

  return (
    <div className="support-chat">
      {open && (
        <section className="support-panel" role="dialog" aria-label="Support chat" onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // The shop closes the product page on Escape; this one was meant for the chat.
          event.stopPropagation();
          close();
        }}>
          <header>
            <div><strong>Orbit support</strong><span role="status">{statusText(chat)}</span></div>
            {live && <button type="button" className="support-end" onClick={endChat}>End chat</button>}
            <button type="button" className="chat-icon-button" aria-label="Close support chat" onClick={close}><X size={20} /></button>
          </header>
          {loadError && <p className="chat-error" role="alert">{loadError}</p>}
          <ChatThread self="customer" messages={messages} inputRef={input}
            names={{ customer: "You", bot: "Orbit bot", agent: chat?.agentName ?? "Support" }}
            placeholder={chat?.status === "closed" ? "Write to start a new chat" : "Write a message"}
            onSend={(body) => send(() => sendText(BASE, body))}
            onSendFile={(file) => send(() => sendFile(BASE, file))}
            intro={<div className="chat-message chat-message--bot">
              <small>Orbit bot</small>
              <p>Hi{user ? ` ${user.name.split(" ")[0]}` : ""}! I’m the Orbit bot. Ask me about orders, returns, invoices or a product, or choose a topic.</p>
            </div>}
            footer={(sendTopic, pending) => (!chat || chat.status === "bot" || chat.status === "closed") && (
              <div className="chat-topics" aria-label="Topics">
                {TOPICS.map((topic) => (
                  <button key={topic} type="button" disabled={pending} onClick={() => sendTopic(topic)}>{topic}</button>
                ))}
              </div>
            )} />
        </section>
      )}
      <button type="button" ref={launcher} className="support-launcher" aria-expanded={open}
        aria-label={open ? "Close support chat" : unread ? `Open support chat, ${unread} new` : "Open support chat"}
        onClick={() => {
          if (open) return close();
          setOpen(true);
          load();
        }}>
        {open ? <X size={24} /> : <MessageCircle size={24} />}
        {unread > 0 && <span className="support-unread">{unread}</span>}
      </button>
    </div>
  );
}
