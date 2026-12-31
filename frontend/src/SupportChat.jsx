import { useEffect, useRef, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import ChatThread from "./ChatThread.jsx";
import { fetchJson } from "./api.js";
import { sendFile, sendText, useServerEvents } from "./supportChat.js";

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
  if (user === undefined || (user && user.role !== "customer")) return null;
  return <CustomerChat key={user?.id ?? "guest"} user={user} />;
}

function CustomerChat({ user }) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [seen, setSeen] = useState(0);
  const input = useRef(null);
  const launcher = useRef(null);
  const wasOpen = useRef(false);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [threadKey, setThreadKey] = useState(0);
  const [denied, setDenied] = useState(false);
  const revision = useRef(0);
  const live = chat && chat.status !== "closed";
  const messages = chat?.messages ?? [];
  const lastId = messages.at(-1)?.id ?? 0;

  // A newer read or write owns the history, activity flag and loading feedback together.
  async function update(request, reading = false) {
    const turn = ++revision.current;
    if (reading) setLoading(true);
    try {
      const { chat: next } = await request();
      if (turn === revision.current) {
        // The guest-capable endpoint can return null instead of 401 after sign-out.
        if (live && next?.id !== chat.id) setThreadKey((key) => key + 1);
        setChat(next);
        writeFlag(Boolean(next && next.status !== "closed"));
        setLoadError("");
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        ++revision.current;
        setChat(null);
        setDenied(true);
      }
      if (!reading) throw error;
      if (turn === revision.current) setLoadError(error.message);
    } finally {
      if (turn === revision.current) setLoading(false);
    }
  }

  const load = () => update(() => fetchJson(BASE), true);

  useEffect(() => {
    if (readFlag() && navigator.onLine) load();
    const disconnect = () => setOffline(true);
    const reconnect = () => setOffline(false);
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    return () => {
      ++revision.current;
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
    };
  }, []);

  const interrupted = useServerEvents(live ? `${BASE}/events?chat=${chat.id}` : null, load, true, offline);
  const wasOffline = useRef(offline);
  useEffect(() => {
    // No event stream exists before the first message. Only retry reads, never sends.
    if (wasOffline.current && !offline && !live && !denied && (open || readFlag())) load();
    wasOffline.current = offline;
  }, [offline]);

  const status = denied ? "Chat access lost" : offline ? "Offline · sending paused"
    : interrupted ? "Connection lost · reconnecting…"
    : loading && !chat ? "Loading conversation…"
    : loadError ? "Unable to update chat" : statusText(chat);

  useEffect(() => { if (open) setSeen(lastId); }, [open, lastId]);
  // On phones the button is hidden behind the open chat, so it can take the focus only afterwards.
  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const unread = open ? 0 : messages.filter(({ id, sender }) => id > seen && sender !== "customer").length;

  const close = () => setOpen(false);

  async function endChat() {
    try {
      await update(() => fetchJson(`${BASE}/close`, { method: "POST" }));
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
            <div><strong>Orbit support</strong><span role="status">{status}</span></div>
            {live && <button type="button" className="support-end" disabled={offline || interrupted} onClick={endChat}>End chat</button>}
            <button type="button" className="chat-icon-button" aria-label="Close support chat" onClick={close}><X size={20} /></button>
          </header>
          {denied && <p className="chat-error" role="alert">Refresh the store to check your session.</p>}
          {!denied && loadError && !offline && (
            <p className="chat-error" role="alert">
              {loadError} <button type="button" disabled={loading} onClick={load}>Retry loading</button>
            </p>
          )}
          {!denied && <ChatThread key={threadKey} paused={offline || interrupted || (loading && !chat)} self="customer" messages={messages} inputRef={input}
            names={{ customer: "You", bot: "Orbit bot", agent: chat?.agentName ?? "Support" }}
            placeholder={chat?.status === "closed" ? "Write to start a new chat" : "Write a message"}
            onSend={(body) => update(() => sendText(BASE, body))}
            onSendFile={(file) => update(() => sendFile(BASE, file))}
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
            )} />}
        </section>
      )}
      <button type="button" ref={launcher} className="support-launcher" aria-expanded={open}
        aria-label={open ? "Close support chat" : unread ? `Open support chat, ${unread} new` : "Open support chat"}
        onClick={() => {
          if (open) return close();
          setOpen(true);
          if (!offline && !denied) load();
        }}>
        {open ? <X size={24} /> : <MessageCircle size={24} />}
        {unread > 0 && <span className="support-unread">{unread}</span>}
      </button>
    </div>
  );
}
