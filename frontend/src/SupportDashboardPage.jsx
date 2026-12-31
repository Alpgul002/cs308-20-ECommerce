import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import ChatThread from "./ChatThread.jsx";
import { fetchJson } from "./api.js";
import { deliveryStatusLabel } from "./orderHistory.js";
import { sendFile, sendText, useLatest, useServerEvents } from "./supportChat.js";

const time = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const post = (url) => fetchJson(url, { method: "POST" });

function CustomerDetails({ customer }) {
  if (!customer) return <p>This customer is a guest, so there is no account to show.</p>;
  return (
    <>
      <dl>
        <dt>Name</dt><dd>{customer.name}</dd>
        <dt>Email</dt><dd>{customer.email}</dd>
        <dt>Home address</dt><dd>{customer.homeAddress}</dd>
      </dl>
      <h3>Orders</h3>
      {customer.orders.length ? (
        <ul>
          {customer.orders.map((order) => (
            <li key={order.id}>
              <strong>#{order.id} · {deliveryStatusLabel(order.status)}</strong>
              <span>{date.format(new Date(order.createdAt))} · {new Intl.NumberFormat("en-US", {
                style: "currency", currency: order.currency
              }).format(order.totalCents / 100)}</span>
              <span>{order.items.map(({ name, quantity }) => `${quantity} × ${name}`).join(", ")}</span>
            </li>
          ))}
        </ul>
      ) : <p>No orders yet.</p>}
      <h3>Bag</h3>
      {customer.cart.length
        ? <ul>{customer.cart.map(({ productId, name, quantity }) => <li key={productId}>{quantity} × {name}</li>)}</ul>
        : <p>The bag is empty.</p>}
      <h3>Wish list</h3>
      {customer.wishlist.length
        ? <ul>{customer.wishlist.map(({ productId, name }) => <li key={productId}>{name}</li>)}</ul>
        : <p>The wish list is empty.</p>}
    </>
  );
}

function ChatList({ title, empty, chats, selected, action, busy, onAction }) {
  return (
    <section aria-label={title}>
      <h2>{title} <span>{chats.length}</span></h2>
      {chats.length === 0 && <p>{empty}</p>}
      <ul>
        {chats.map((chat) => (
          <li key={chat.id} className={chat.id === selected ? "selected" : undefined}>
            <div>
              <strong>{chat.customerName}{!chat.hasAccount && ` #${chat.id}`}</strong>
              <time dateTime={chat.requestedAt}>{time.format(new Date(chat.requestedAt))}</time>
            </div>
            <p>{chat.lastMessage}</p>
            {action === "Open" && chat.needsReply && <span className="needs-reply">Needs a reply</span>}
            <button type="button" className="edit-product" disabled={busy} aria-label={`${action} chat with ${chat.customerName}, number ${chat.id}`}
              onClick={() => onAction(chat.id)}>{action}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// PDF item 13: agents see the queue, take a chat and answer with the customer's details beside it.
export default function SupportDashboardPage({ onBack, onSignIn }) {
  const [lists, runLists, resetLists] = useLatest(null);
  const [chat, runChat, resetChat] = useLatest(null);
  const [busy, setBusy] = useState(false);
  const [problem, setError] = useState(null);
  const [accessError, setAccessError] = useState(null);
  const error = accessError ?? problem;
  const blocked = useRef(false);
  const heading = useRef(null);
  const input = useRef(null);
  const openId = chat?.id;
  const url = `/api/support/chats/${openId}`;

  // All agent requests, including sends handled by ChatThread, share this boundary.
  // Resetting both useLatest counters invalidates pending queue and chat responses.
  async function authorized(request) {
    if (blocked.current) return;
    try {
      return await request();
    } catch (failure) {
      if (!blocked.current && (failure.status === 401 || failure.status === 403)) {
        blocked.current = true;
        resetLists(null);
        resetChat(null);
        setAccessError(failure);
      }
      throw failure;
    }
  }

  const loadLists = () => authorized(() => runLists(() => fetchJson("/api/support/chats")));
  const openChat = (request) => authorized(() => runChat(async () => {
    try {
      return (await request()).chat;
    } catch (failure) {
      // An unassigned conversation is hidden with 404. Keep the agent's queue.
      if (failure.status !== 404) throw failure;
      setError(failure);
      return null;
    }
  }));

  async function attempt(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure);
      // Someone else may have taken the chat, so show the queue as it is now.
      if (failure.status === 409) loadLists().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  // Called for every change in any chat this agent can see.
  function refresh() {
    loadLists().then(() => setError(null)).catch(setError);
    if (openId) openChat(() => fetchJson(url)).catch(setError);
  }

  useEffect(() => {
    blocked.current = false;
    heading.current.focus();
    loadLists().catch(setError);
    return () => { blocked.current = true; };
  }, []);
  useServerEvents(accessError ? null : "/api/support/events", refresh, true);
  useEffect(() => { if (openId) input.current?.focus(); }, [openId]);

  const expired = error?.status === 401;
  return (
    <main className="page-container support-dashboard">
      <button type="button" className="login-back" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" /> Back to store</button>
      <p className="eyebrow">SUPPORT AGENT</p>
      <h1 ref={heading} tabIndex={-1}>Support dashboard</h1>
      {error && (
        <div className="support-problem">
          <p role="alert">{expired ? "Your session expired." : error.status === 403 ? "Only support agents can open customer chats." : error.message}</p>
          {expired ? <button type="button" className="login-trigger" onClick={onSignIn}>Sign in again</button>
            : error.status !== 403 && <button type="button" className="login-trigger" onClick={refresh}>Refresh</button>}
        </div>
      )}
      {!lists || accessError ? !error && <p role="status">Loading chats…</p> : (
        <div className="support-layout">
          <div className="support-lists">
            <ChatList title="Waiting" empty="Nobody is waiting." chats={lists.waiting} action="Claim" busy={busy}
              onAction={(id) => attempt(async () => {
                await openChat(() => post(`/api/support/chats/${id}/claim`));
                await loadLists();
              })} />
            <ChatList title="My chats" empty="Claim a chat to start." chats={lists.active} selected={openId} action="Open" busy={busy}
              onAction={(id) => attempt(() => openChat(() => fetchJson(`/api/support/chats/${id}`)))} />
          </div>
          {!chat ? <div className="support-empty"><p>Claim or open a chat to read it.</p></div> : (
            <>
              <section className="support-conversation" aria-label={`Chat ${chat.id}`}>
                <header>
                  <h2>{chat.customer?.name ?? `Guest #${chat.id}`}</h2>
                  {chat.status === "active"
                    ? <button type="button" className="support-end" disabled={busy}
                      onClick={() => attempt(async () => { await openChat(() => post(`${url}/close`)); await loadLists(); })}>End chat</button>
                    : <button type="button" className="support-end" onClick={() => resetChat(null)}>Close</button>}
                </header>
                <ChatThread key={chat.id} self="agent" messages={chat.messages} inputRef={input} closed={chat.status !== "active"}
                  names={{ customer: "Customer", bot: "Orbit bot", agent: "You" }} placeholder="Write a reply"
                  onSend={(body) => openChat(() => sendText(url, body))}
                  onSendFile={(file) => openChat(() => sendFile(url, file))}
                  footer={chat.status === "closed" && <p className="chat-ended" role="status">This chat has ended.</p>} />
              </section>
              <aside className="support-details" aria-label="Customer details">
                <h2>Customer</h2>
                {chat.status === "active" ? <CustomerDetails customer={chat.customer} /> : <p>Details are hidden after the chat ends.</p>}
              </aside>
            </>
          )}
        </div>
      )}
    </main>
  );
}
