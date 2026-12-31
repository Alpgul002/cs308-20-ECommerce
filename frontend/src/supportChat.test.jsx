// @vitest-environment jsdom
// PDF item 13: the chat window for customers and the agent's dashboard.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SupportChat from "./SupportChat.jsx";
import SupportDashboardPage from "./SupportDashboardPage.jsx";

const at = "2026-12-25T10:00:00.000Z";
const message = (id, sender, body, file = null) => ({ id, sender, body, file, createdAt: at });
let root, host, routes, streams, fetch;
const button = (text) => [...host.querySelectorAll("button")]
  .find((node) => node.textContent.trim() === text || node.getAttribute("aria-label")?.startsWith(text));
const click = (text) => act(async () => button(text).click());
const render = (element) => act(async () => root.render(element));
const push = (index = streams.length - 1) => act(async () => streams[index].onmessage({ data: "changed" }));
const write = (value) => act(async () => {
  const box = host.querySelector("textarea");
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});
const calls = (method) => fetch.mock.calls.filter(([, options]) => (options.method ?? "GET") === method).map(([url]) => url);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  streams = [];
  vi.stubGlobal("EventSource", class {
    static CLOSED = 2;
    constructor(url) { this.url = url; streams.push(this); }
    close() { this.closed = true; }
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  routes = {};
  fetch = vi.fn(async (url, options) => {
    const answer = routes[`${options.method ?? "GET"} ${url}`];
    if (!answer) throw new Error(`Unexpected request ${options.method} ${url}`);
    const body = typeof answer === "function" ? await answer(options) : answer;
    return body instanceof Response ? body : Response.json(body);
  });
  vi.stubGlobal("fetch", fetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("is offered to guests and customers, never to staff, and costs nothing until it is opened", async () => {
  await render(<SupportChat user={undefined} />);
  expect(host.innerHTML).toBe("");
  await render(<SupportChat user={{ id: 1, name: "Boss", role: "product_manager" }} />);
  expect(host.innerHTML).toBe("");
  await render(<SupportChat user={null} />);
  expect(button("Open support chat")).toBeDefined();
  expect(fetch).not.toHaveBeenCalled();
});

it("sends a message, shows the bot's answer and follows live updates", async () => {
  routes["GET /api/support/chat"] = { chat: null };
  await render(<SupportChat user={null} />);
  await click("Open support chat");
  expect(host.textContent).toContain("I’m the Orbit bot");
  const messages = [message(1, "customer", "hello"), message(2, "bot", "Hello! What can I help you with?")];
  routes["POST /api/support/chat/messages"] = (options) => {
    expect(JSON.parse(options.body)).toEqual({ body: "hello" });
    return Response.json({ chat: { id: 5, status: "bot", agentName: null, messages } }, { status: 201 });
  };
  await write("  hello ");
  await click("Send message");
  expect(host.querySelector("textarea").value).toBe("");
  expect(host.textContent).toContain("What can I help you with?");
  expect(streams.at(-1).url).toBe("/api/support/chat/events?chat=5");

  routes["GET /api/support/chat"] = {
    chat: { id: 5, status: "active", agentName: "Deniz", messages: [...messages, message(3, "agent", "I can help.")] }
  };
  await push();
  expect(host.textContent).toContain("Deniz is here");
  expect(host.textContent).toContain("I can help.");
  expect(button("Talk to an agent")).toBeUndefined();
});

it("a topic button asks the bot", async () => {
  routes["GET /api/support/chat"] = { chat: null };
  routes["POST /api/support/chat/messages"] = { chat: {
    id: 5, status: "waiting", agentName: null, messages: [message(1, "customer", "Talk to an agent"), message(2, "bot", "Passing you on.")]
  } };
  await render(<SupportChat user={{ id: 1, name: "Ayse Yilmaz", role: "customer" }} />);
  await click("Open support chat");
  expect(host.textContent).toContain("Hi Ayse!");
  await click("Talk to an agent");
  expect(host.textContent).toContain("Waiting for an agent…");
});

it("keeps the text when sending fails", async () => {
  routes["GET /api/support/chat"] = { chat: null };
  routes["POST /api/support/chat/messages"] = () => Response.json({ error: "You are sending messages too quickly." }, { status: 429 });
  await render(<SupportChat user={null} />);
  await click("Open support chat");
  await write("hello");
  await click("Send message");
  expect(host.querySelector('[role="alert"]').textContent).toContain("too quickly");
  expect(host.querySelector("textarea").value).toBe("hello");
});

it("returning visitors see how many answers they missed, and signing out clears the chat", async () => {
  window.localStorage.setItem("orbit-support-chat", "1");
  routes["GET /api/support/chat"] = { chat: {
    id: 5, status: "active", agentName: "Deniz", messages: [message(1, "customer", "hi"), message(2, "agent", "secret order detail")]
  } };
  await render(<SupportChat user={{ id: 1, name: "Ayse", role: "customer" }} />);
  expect(button("Open support chat, 1 new")).toBeDefined();
  await click("Open support chat");
  expect(host.textContent).toContain("secret order detail");
  routes["GET /api/support/chat"] = { chat: null };
  await render(<SupportChat user={null} />);
  expect(host.textContent).not.toContain("secret order detail");
  expect(streams.every(({ closed }) => closed)).toBe(true);
});

it("refuses a file over 10 MB before uploading, and shows received files", async () => {
  const image = { id: 9, name: "box.png", mediaType: "image/png", size: 2048 };
  const pdf = { id: 10, name: "guide.pdf", mediaType: "application/pdf", size: 2048 };
  routes["GET /api/support/chat"] = { chat: {
    id: 5, status: "active", agentName: "Deniz", messages: [message(1, "customer", "", image), message(2, "agent", "", pdf)]
  } };
  await render(<SupportChat user={null} />);
  await click("Open support chat");
  expect(host.querySelector('img[alt="box.png"]').getAttribute("src")).toBe("/api/support/files/9");
  expect(host.querySelector('a[download="guide.pdf"]').textContent).toContain("2 KB");
  const picker = host.querySelector('input[type="file"]');
  Object.defineProperty(picker, "files", { configurable: true, value: [{ name: "film.mp4", size: 10 * 1024 * 1024 + 1 }] });
  await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
  expect(host.querySelector('[role="alert"]').textContent).toBe("Files can be up to 10 MB.");
  expect(calls("POST")).toEqual([]);
});

// ---- Agent ----------------------------------------------------------------------------------

const waiting = {
  id: 5, status: "waiting", requestedAt: at, customerName: "Ayse Yilmaz", hasAccount: true, lastMessage: "agent", needsReply: true
};
const claimed = {
  id: 5, status: "active", messages: [message(1, "customer", "Where is my order?")],
  customer: {
    name: "Ayse Yilmaz", email: "ayse@example.com", homeAddress: "Tuzla", cart: [{ productId: "p-102", name: "Pocket Speaker", quantity: 2 }],
    wishlist: [], orders: [{ id: 3, status: "in-transit", createdAt: at, totalCents: 1200, currency: "USD", items: [{ productId: "p-1", name: "Mouse", quantity: 1 }] }]
  }
};

it("an agent claims a chat, sees the customer's details and answers", async () => {
  routes["GET /api/support/chats"] = { waiting: [waiting], active: [] };
  await render(<SupportDashboardPage />);
  expect(host.textContent).toContain("Ayse Yilmaz");
  expect(host.textContent).not.toContain("ayse@example.com");
  routes["POST /api/support/chats/5/claim"] = { chat: claimed };
  routes["GET /api/support/chats"] = { waiting: [], active: [{ ...waiting, status: "active" }] };
  await click("Claim chat with Ayse Yilmaz");
  const details = host.querySelector(".support-details").textContent;
  for (const text of ["ayse@example.com", "#3 · In transit", "1 × Mouse", "2 × Pocket Speaker", "The wish list is empty."]) {
    expect(details).toContain(text);
  }
  expect(host.textContent).toContain("Needs a reply");
  routes["POST /api/support/chats/5/messages"] = { chat: { ...claimed, messages: [...claimed.messages, message(2, "agent", "It is on its way.")] } };
  await write("It is on its way.");
  await click("Send message");
  expect(host.querySelector(".support-conversation").textContent).toContain("It is on its way.");
});

it("live updates refresh the queue and the open chat", async () => {
  routes["GET /api/support/chats"] = { waiting: [], active: [] };
  await render(<SupportDashboardPage />);
  expect(host.textContent).toContain("Nobody is waiting.");
  expect(streams[0].url).toBe("/api/support/events");
  routes["GET /api/support/chats"] = { waiting: [waiting], active: [] };
  await push(0);
  expect(button("Claim chat with Ayse Yilmaz")).toBeDefined();
});

it("says so when another agent was faster", async () => {
  routes["GET /api/support/chats"] = { waiting: [waiting], active: [] };
  await render(<SupportDashboardPage />);
  routes["GET /api/support/chats"] = { waiting: [], active: [] };
  routes["POST /api/support/chats/5/claim"] = () => Response.json({ error: "This chat is no longer waiting." }, { status: 409 });
  await click("Claim chat with Ayse Yilmaz");
  expect(host.querySelector('[role="alert"]').textContent).toBe("This chat is no longer waiting.");
  expect(host.textContent).toContain("Nobody is waiting.");
});

it("asks an agent whose session ended to sign in", async () => {
  const signIn = vi.fn();
  routes["GET /api/support/chats"] = () => Response.json({ error: "Please sign in." }, { status: 401 });
  await render(<SupportDashboardPage onSignIn={signIn} />);
  await click("Sign in again");
  expect(signIn).toHaveBeenCalledOnce();
});

async function openPrivateChat() {
  routes["GET /api/support/chats"] = { waiting: [], active: [{ ...waiting, status: "active" }] };
  routes["GET /api/support/chats/5"] = { chat: { ...claimed, messages: [
    ...claimed.messages, message(2, "customer", null, { id: 8, name: "private.png", mediaType: "image/png" })
  ] } };
  await render(<SupportDashboardPage />);
  await click("Open chat with Ayse");
  expect(host.querySelector('img[alt="private.png"]')).toBeTruthy();
  expect(host.textContent).toContain(claimed.customer.email);
}

function expectPrivateDataGone() {
  expect(host.querySelector(".support-layout, textarea, img, video")).toBeNull();
  expect(host.textContent).not.toMatch(/Ayse|ayse@example|Pocket Speaker|Mouse|Where is my order/);
  expect(streams[0].closed).toBe(true);
}

it.each([401, 403])("blocks the dashboard on a %s send and ignores both late refreshes", async (status) => {
  await openPrivateChat();
  const lists = Promise.withResolvers();
  const chat = Promise.withResolvers();
  routes["GET /api/support/chats"] = () => lists.promise;
  routes["GET /api/support/chats/5"] = () => chat.promise;
  await push();
  routes["POST /api/support/chats/5/messages"] = () => Response.json({ error: "Denied" }, { status });
  await write("Hello");
  await click("Send message");
  expectPrivateDataGone();
  await act(async () => {
    lists.resolve({ waiting: [waiting], active: [] });
    chat.resolve({ chat: claimed });
  });
  expectPrivateDataGone();
  expect(host.textContent).toContain(status === 401 ? "Sign in again" : "Only support agents");
  const count = fetch.mock.calls.length;
  await push();
  expect(fetch).toHaveBeenCalledTimes(count);
});

it("checks access when the event stream closes and clears an expired queue", async () => {
  await openPrivateChat();
  routes["GET /api/support/chats"] = () => Response.json({ error: "Expired" }, { status: 401 });
  streams[0].readyState = EventSource.CLOSED;
  await act(async () => streams[0].onerror());
  expectPrivateDataGone();
});

it("keeps access on network errors and clears only the unavailable chat on 404", async () => {
  await openPrivateChat();
  routes["POST /api/support/chats/5/close"] = () => { throw new TypeError(); };
  await click("End chat");
  expect(button("Refresh")).toBeDefined();
  expect(host.textContent).toContain(claimed.customer.email);
  routes["GET /api/support/chats/5"] = () => Response.json({ error: "Chat not found." }, { status: 404 });
  await click("Refresh");
  expect(host.querySelector(".support-details, .support-conversation")).toBeNull();
  expect(host.querySelector(".support-lists")).toBeTruthy();
  expect(streams[0].closed).toBeFalsy();
});
