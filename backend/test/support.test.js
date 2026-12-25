// PDF item 13: live support chat. A bot answers first and passes the customer to an agent.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import request from "supertest";
import { ROLES } from "../src/auth.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { botReply } from "../src/supportBot.js";
import { MAX_FILE_BYTES } from "../src/supportFiles.js";
import {
  STAFF_PASSWORD, createStaff, createTestApp, signInAsStaff, signUpCustomer, validCustomer
} from "../test-support/helpers.js";

const card = { cardNumber: "4242424242424242", cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123" };
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let db, app;
beforeEach(() => { ({ db, app } = createTestApp({ supportLimit: 1000, supportFileLimit: 1000 })); });
afterEach(() => db.close());

const say = (agent, body) => agent.post("/api/support/chat/messages").send({ body });
const chatOf = async (agent) => (await agent.get("/api/support/chat").expect(200)).body.chat;
const last = (chat) => chat.messages.at(-1);
const upload = (agent, content, name = "photo.png", url = "/api/support/chat/files") => agent.post(url)
  .set("Content-Type", "application/octet-stream").set("X-File-Name", encodeURIComponent(name)).send(content);

async function secondAgent() {
  const { email } = await createStaff(db, ROLES.SUPPORT_AGENT, "second@orbit.test");
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email, password: STAFF_PASSWORD }).expect(200);
  return agent;
}

// A guest waiting in the queue and an agent who has not claimed the chat yet.
async function waitingGuest() {
  const guest = request.agent(app);
  const { body } = await say(guest, "I want to talk to an agent").expect(201);
  return { guest, id: body.chat.id, agent: await signInAsStaff(app, db, ROLES.SUPPORT_AGENT) };
}

// ---- Bot ------------------------------------------------------------------------------------

test("a guest writes and the bot answers at once", async () => {
  const guest = request.agent(app);
  assert.equal(await chatOf(guest), null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM support_chats").get().n, 0);
  const response = await say(guest, "  hello  ").expect(201);
  assert.match(response.headers["set-cookie"][0], /^orbit_support=.*HttpOnly; SameSite=Lax/);
  const { chat } = response.body;
  assert.equal(chat.status, "bot");
  assert.deepEqual(chat.messages.map(({ sender, body }) => [sender, body]),
    [["customer", "hello"], ["bot", "Hello! What can I help you with?"]]);
  assert.deepEqual(await chatOf(guest), chat);
  assert.equal(await chatOf(request.agent(app)), null);
});

test("the bot answers from the customer's own orders", async () => {
  const customer = await signUpCustomer(app);
  const manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
  const userId = db.prepare("SELECT id FROM users WHERE role = 'customer'").get().id;
  const ask = (text) => botReply(db, { userId, text }).body;
  assert.equal(ask("Where is my order?"), "You haven't placed any orders yet.");
  for (const key of ["bot-order-1", "bot-order-2"]) {
    await customer.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
    await customer.post("/api/checkout").set("Idempotency-Key", key).send({ payment: card }).expect(201);
  }
  await manager.patch("/api/deliveries/1").send({ status: "in-transit" }).expect(200);
  assert.equal(ask("Where is my order?"), "Order #2 is being prepared.\nOrder #1 is on its way to you.");
  assert.equal(ask("track order #1"), "Order #1 is on its way to you.");
  assert.match(ask("where is order 7"), /can't find order #7/);
  assert.match(ask("How do I cancel an order?"), /can still cancel #2:/);
  assert.match(ask("cancel order 1"), /Order #1 is on its way to you, so it can't be cancelled/);
  // Another customer or a guest learns nothing about them.
  assert.match(botReply(db, { userId: null, text: "where is order 1" }).body, /Sign in/);
  await signUpCustomer(app, { email: "other@example.com" });
  assert.match(botReply(db, { userId: userId + 2, text: "where is order 1" }).body, /haven't placed any/);
});

test("the bot knows products, returns, invoices and payment, and admits what it does not know", () => {
  const ask = (text) => botReply(db, { userId: null, text });
  assert.equal(ask("Is the MOUSE in stock?").body, "Precision Mouse: $54.99, 42 in stock.");
  assert.equal(ask("mirrorless camera price").body, "Mirrorless Camera: $849.99, sold out.");
  assert.match(ask("Can I get a refund?").body, /within 30 days/);
  assert.match(ask("I need my invoice").body, /View invoice/);
  assert.match(ask("my card was declined").body, /nothing is charged/);
  assert.match(ask("qwerty").body, /didn't understand/);
  assert.match(ask("???").body, /didn't understand/);
  for (const text of ["agent", "Talk to an agent", "can I speak to a person", "HUMAN please"]) {
    assert.equal(ask(text).handoff, true, text);
  }
  for (const text of ["hello", "Where is my order?", "refund"]) assert.equal(ask(text).handoff, false, text);
});

test("empty, oversized and non-text messages are refused", async () => {
  for (const body of [undefined, "", "   ", 5, "a".repeat(2001)]) await say(request(app), body).expect(400);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM support_chats").get().n, 0);
  await say(request(app), "a".repeat(2000)).expect(201);
});

test("a flood of messages is stopped", async (t) => {
  const small = createTestApp({ supportLimit: 3 });
  t.after(() => small.db.close());
  const guest = request.agent(small.app);
  for (let i = 0; i < 3; i++) await say(guest, "hello").expect(201);
  await say(guest, "hello").expect(429);
});

test("one visitor cannot fill the disk with files, even over several chats", async (t) => {
  const small = createTestApp({ supportFileLimit: 2 });
  t.after(() => small.db.close());
  for (let i = 0; i < 2; i++) await upload(request(small.app), PNG).expect(201);
  await upload(request(small.app), PNG).expect(429);
  await say(request(small.app), "hello").expect(201);
});

// ---- Queue and agents --------------------------------------------------------------------------

test("asking for a person puts the chat in the queue and the bot goes quiet", async () => {
  const { guest, id, agent } = await waitingGuest();
  await say(request(app), "hello").expect(201); // Still with the bot, so not in the queue.
  await say(guest, "It is about my bag").expect(201);
  const chat = await chatOf(guest);
  assert.equal(chat.status, "waiting");
  assert.deepEqual(chat.messages.map(({ sender }) => sender), ["customer", "bot", "customer"]);
  const { body } = await agent.get("/api/support/chats").expect(200);
  assert.deepEqual(body.waiting.map((c) => [c.id, c.customerName, c.hasAccount, c.lastMessage]), [[id, "Guest", false, "It is about my bag"]]);
  assert.deepEqual(body.active, []);
});

test("an agent claims a chat and both sides talk", async () => {
  const { guest, id, agent } = await waitingGuest();
  await agent.get(`/api/support/chats/${id}`).expect(404); // Not readable before it is claimed.
  const claimed = await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  assert.equal(claimed.body.chat.status, "active");
  assert.equal(claimed.body.chat.customer, null);
  await agent.post(`/api/support/chats/${id}/messages`).send({ body: "Hi, how can I help?" }).expect(201);
  const seen = await chatOf(guest);
  assert.equal(seen.agentName, "Staff Member");
  assert.deepEqual([last(seen).sender, last(seen).body], ["agent", "Hi, how can I help?"]);
  await say(guest, "Where is my order?").expect(201);
  const { body } = await agent.get("/api/support/chats").expect(200);
  assert.deepEqual([body.waiting.length, body.active[0].id, body.active[0].needsReply], [0, id, true]);
  assert.equal(last((await agent.get(`/api/support/chats/${id}`).expect(200)).body.chat).body, "Where is my order?");
});

test("of two agents who claim one chat, exactly one gets it and the other cannot read it", async () => {
  const { id, agent } = await waitingGuest();
  const other = await secondAgent();
  const responses = await Promise.all([agent, other].map((a) => a.post(`/api/support/chats/${id}/claim`)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const loser = responses[0].status === 409 ? agent : other;
  await loser.get(`/api/support/chats/${id}`).expect(404);
  for (const action of ["messages", "close"]) {
    await loser.post(`/api/support/chats/${id}/${action}`).send({ body: "hi" }).expect(404);
  }
  assert.deepEqual((await loser.get("/api/support/chats").expect(200)).body, { waiting: [], active: [] });
});

test("the agent of a signed-in customer sees profile, bag, wish list and orders, but no secrets", async () => {
  const customer = await signUpCustomer(app);
  await customer.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  await customer.post("/api/checkout").set("Idempotency-Key", "context-key-1").send({ payment: card }).expect(201);
  await customer.put("/api/cart/items/p-102").send({ quantity: 2 }).expect(200);
  db.prepare("INSERT INTO wishlist_items (user_id, product_id) SELECT id, 'p-104' FROM users WHERE role = 'customer'").run();
  const { body: { chat: { id } } } = await say(customer, "agent").expect(201);
  const agent = await signInAsStaff(app, db, ROLES.SUPPORT_AGENT);
  const { body } = await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  const { customer: context } = body.chat;
  assert.deepEqual([context.name, context.email], ["Ayse Yilmaz", "ayse@example.com"]);
  assert.deepEqual(context.cart, [{ productId: "p-102", name: "Pocket Speaker", quantity: 2 }]);
  assert.deepEqual(context.wishlist, [{ productId: "p-104", name: "Ultrabook 14" }]);
  assert.deepEqual(context.orders.map((o) => [o.id, o.status, o.items[0].name]), [[1, "processing", "Studio Headphones"]]);
  assert.doesNotMatch(JSON.stringify(body), /password|tax|1234567890|4242/i);
  await agent.post(`/api/support/chats/${id}/close`).expect(200);
  assert.equal((await agent.get(`/api/support/chats/${id}`).expect(200)).body.chat.customer, null);
});

test("either side can end the chat, and the next message starts a new one with the bot", async () => {
  const { guest, id, agent } = await waitingGuest();
  await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  await agent.post(`/api/support/chats/${id}/close`).expect(200);
  assert.equal((await chatOf(guest)).status, "closed");
  await agent.post(`/api/support/chats/${id}/messages`).send({ body: "One more thing" }).expect(409);
  await guest.post("/api/support/chat/close").expect(404);
  const { body } = await say(guest, "hello again").expect(201);
  assert.notEqual(body.chat.id, id);
  assert.equal(body.chat.status, "bot");
  assert.equal((await guest.post("/api/support/chat/close").expect(200)).body.chat.status, "closed");
  db.prepare("UPDATE support_chats SET closed_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal(await chatOf(guest), null);
});

test("each side only reaches its own routes", async () => {
  const { id, guest } = await waitingGuest();
  const customer = await signUpCustomer(app);
  const manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
  for (const path of ["/api/support/chats", `/api/support/chats/${id}`, "/api/support/events"]) {
    await guest.get(path).expect(401);
    await customer.get(path).expect(403);
    await manager.get(path).expect(403);
  }
  await customer.post(`/api/support/chats/${id}/claim`).expect(403);
  await say(manager, "hello").expect(403);
  await request(app).get("/api/support/chat/events").expect(404);
  await say(guest, "hello").set("Origin", "https://evil.example").expect(403);
});

// ---- Signing in ----------------------------------------------------------------------------------

test("a guest who signs in keeps the chat, and the agent now sees the account", async () => {
  await signUpCustomer(app);
  const { guest, id, agent } = await waitingGuest();
  await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  const { email, password } = validCustomer();
  const login = await guest.post("/api/auth/login").send({ email, password }).expect(200);
  assert.ok(login.headers["set-cookie"].some((c) => c.startsWith("orbit_support=;")));
  assert.equal((await chatOf(guest)).id, id);
  assert.equal((await agent.get(`/api/support/chats/${id}`).expect(200)).body.chat.customer.email, email);
  await guest.post("/api/auth/logout").expect(200);
  assert.equal(await chatOf(guest), null);
});

test("signing in never drops a live agent for an older chat with the bot, or the other way round", async () => {
  const account = await signUpCustomer(app);
  const { email, password } = validCustomer();
  await say(account, "hello").expect(201);
  const { guest, id } = await waitingGuest();
  await guest.post("/api/auth/login").send({ email, password }).expect(200);
  assert.equal((await chatOf(account)).id, id);

  const second = request.agent(app);
  await say(second, "hello").expect(201);
  await second.post("/api/auth/login").send({ email, password }).expect(200);
  assert.equal((await chatOf(second)).id, id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM support_chats WHERE status <> 'closed'").get().n, 1);
});

test("a staff sign-in on the same browser does not take over the guest's chat", async () => {
  const { guest, id } = await waitingGuest();
  await guest.post("/api/auth/login").send({ email: `${ROLES.SUPPORT_AGENT}@orbit.test`, password: STAFF_PASSWORD }).expect(200);
  assert.equal(db.prepare("SELECT user_id FROM support_chats WHERE id = ?").get(id).user_id, null);
});

// ---- Files ------------------------------------------------------------------------------------------

test("customers and agents exchange files that nobody else can open", async () => {
  const { guest, id, agent } = await waitingGuest();
  const sent = await upload(guest, PNG, "fatura ekranı.png").expect(201);
  const { file } = last(sent.body.chat);
  assert.deepEqual(file, { id: file.id, name: "fatura ekranı.png", mediaType: "image/png", size: PNG.length });
  await agent.get(`/api/support/files/${file.id}`).expect(404); // Not claimed yet.
  await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  const opened = await agent.get(`/api/support/files/${file.id}`).expect(200);
  assert.deepEqual(opened.body, PNG);
  assert.equal(opened.headers["content-type"], "image/png");
  assert.equal(opened.headers["x-content-type-options"], "nosniff");
  assert.match(opened.headers["content-security-policy"], /sandbox/);

  const answer = await upload(agent, Buffer.from("%PDF-1.7 test"), "guide.pdf", `/api/support/chats/${id}/files`).expect(201);
  const pdf = last(answer.body.chat).file;
  const download = await guest.get(`/api/support/files/${pdf.id}`).expect(200);
  assert.match(download.headers["content-disposition"], /^attachment; filename=guide\.pdf$/);
  for (const stranger of [request(app), await signUpCustomer(app), await secondAgent()]) {
    await stranger.get(`/api/support/files/${file.id}`).expect(404);
  }
});

test("the file type is read from the content, so a web page cannot pose as a picture", async () => {
  const guest = request.agent(app);
  for (const content of ["<html><script>alert(1)</script></html>", "<svg xmlns='http://www.w3.org/2000/svg'/>", "MZ program"]) {
    await upload(guest, Buffer.from(content), "photo.png").expect(400);
  }
  await upload(guest, Buffer.alloc(0)).expect(400);
  await guest.post("/api/support/chat/files").set("Content-Type", "text/plain").send("hello").expect(400);
  const named = await upload(guest, PNG, "../../etc/pass\u0000wd\r\n.png").expect(201);
  assert.equal(named.body.chat.messages[0].file.name, "....etcpasswd.png");
  assert.match(named.body.chat.messages[1].body, /support team can/);
  await upload(guest, PNG).set("X-File-Name", "%E0%A4%A").expect(201);
});

test("a video can be read in parts, which Safari needs to play it", async () => {
  const guest = request.agent(app);
  const video = Buffer.concat([Buffer.from("00000018", "hex"), Buffer.from("ftypmp42"), Buffer.alloc(88, 7)]);
  const { body } = await upload(guest, video, "box.mp4").expect(201);
  const { file } = body.chat.messages[0];
  assert.equal(file.mediaType, "video/mp4");
  const read = (range) => guest.get(`/api/support/files/${file.id}`).set("Range", range);
  const first = await read("bytes=0-1").expect(206);
  assert.equal(first.headers["content-range"], "bytes 0-1/100");
  assert.deepEqual(first.body, video.subarray(0, 2));
  assert.deepEqual((await read("bytes=90-").expect(206)).body, video.subarray(90));
  assert.deepEqual((await read("bytes=0-1,5-6").expect(200)).body, video);
  assert.equal((await read("bytes=500-").expect(416)).headers["content-range"], "bytes */100");
});

test("files up to 10 MB are accepted, larger ones and more than 20 are not", async () => {
  const guest = request.agent(app);
  const file = Buffer.concat([PNG, Buffer.alloc(MAX_FILE_BYTES - PNG.length)]);
  await upload(guest, file).expect(201);
  await upload(guest, Buffer.concat([file, Buffer.alloc(1)])).expect(413);
  for (let i = 1; i < 20; i++) await upload(guest, PNG).expect(201);
  await upload(guest, PNG).expect(409);
  assert.equal((await chatOf(guest)).messages.length, 40);
});

// ---- Live updates -----------------------------------------------------------------------------------

test("open pages hear about changes at once, and only about their own chat", async (t) => {
  const { guest, id, agent } = await waitingGuest();
  const stranger = request.agent(app);
  await say(stranger, "hello").expect(201);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function listen(client, path) {
    const cookie = client.jar.getCookies({ domain: "127.0.0.1", path: "/", secure: false, script: false }).toValueString();
    const response = await fetch(base + path, { headers: { cookie } });
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    const heard = { events: 0 };
    (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) heard.events += decoder.decode(chunk).split("data: changed").length - 1;
    })().catch(() => {});
    return heard;
  }
  const until = async (check) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(check());
  };
  const customerSide = await listen(guest, "/api/support/chat/events");
  const strangerSide = await listen(stranger, "/api/support/chat/events");
  const agentSide = await listen(agent, "/api/support/events");
  await until(() => customerSide.events === 1 && strangerSide.events === 1 && agentSide.events === 1);
  await agent.post(`/api/support/chats/${id}/claim`).expect(200);
  await agent.post(`/api/support/chats/${id}/messages`).send({ body: "Hi" }).expect(201);
  await until(() => customerSide.events === 3 && agentSide.events === 3);
  assert.equal(strangerSide.events, 1);
});

// ---- Table rules --------------------------------------------------------------------------------------

test("a chat has one owner, one open conversation, and an agent once it is active", () => {
  const user = db.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES ('A', 'a@b.co', 'h', 'support_agent')
  `).run().lastInsertRowid;
  const open = db.prepare("INSERT INTO support_chats (user_id, guest_hash) VALUES (?, ?)");
  assert.throws(() => open.run(null, null), /CHECK/);
  assert.throws(() => open.run(user, "g"), /CHECK/);
  const { lastInsertRowid: chat } = open.run(user, null);
  assert.throws(() => open.run(user, null), /UNIQUE/);
  open.run(null, "guest-1");
  assert.throws(() => open.run(null, "guest-1"), /UNIQUE/);
  assert.throws(() => db.prepare("UPDATE support_chats SET status = 'waiting' WHERE id = ?").run(chat), /CHECK/);
  assert.throws(() => db.prepare("UPDATE support_chats SET status = 'active', requested_at = 'now' WHERE id = ?").run(chat), /CHECK/);
  assert.throws(() => db.prepare("UPDATE support_chats SET status = 'closed' WHERE id = ?").run(chat), /CHECK/);
});

test("old guest chats are deleted when a new one starts; accounts and the queue stay", async () => {
  const { id } = await waitingGuest();
  await say(await signUpCustomer(app), "hello").expect(201);
  await say(request(app), "hello").expect(201);
  db.prepare("UPDATE support_chats SET created_at = '2020-01-01T00:00:00.000Z'").run();
  await say(request(app), "hello").expect(201);
  const rows = db.prepare("SELECT id, user_id IS NOT NULL AS account, status FROM support_chats ORDER BY id").raw().all();
  assert.deepEqual(rows.map(([, account, status]) => [account, status]), [[0, "waiting"], [1, "bot"], [0, "bot"]]);
  assert.equal(rows[0][0], id);
});

test("chats from before the bot keep their messages, files and rules", (t) => {
  const old = new Database(":memory:");
  t.after(() => old.close());
  old.pragma("foreign_keys = ON");
  runMigrations(old, migrations.filter(({ version }) => version <= 17));
  old.exec(`
    INSERT INTO users (id, name, email, password_hash, role) VALUES (3, 'Agent', 'agent@example.test', 'h', 'support_agent');
    INSERT INTO support_chats (id, guest_hash) VALUES (4, 'waiting');
    INSERT INTO support_chats (id, guest_hash, agent_id, status) VALUES (5, 'active', 3, 'active');
    INSERT INTO support_chats (id, guest_hash, status) VALUES (6, 'closed', 'waiting');
    INSERT INTO support_messages (id, chat_id, sender, body) VALUES (8, 4, 'customer', 'Hello'), (9, 5, 'agent', ''), (10, 6, 'customer', 'Bye');
    INSERT INTO support_attachments (message_id, file_name, media_type, content) VALUES (9, 'a.pdf', 'application/pdf', x'25504446');
    UPDATE support_chats SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE id = 6;
  `);
  runMigrations(old);
  assert.deepEqual(old.prepare("SELECT id, status, requested_at = created_at AS asked FROM support_chats").raw().all(),
    [[4, "waiting", 1], [5, "active", 1], [6, "closed", 1]]);
  assert.deepEqual(old.prepare("SELECT id, chat_id, body FROM support_messages").raw().all(),
    [[8, 4, "Hello"], [9, 5, ""], [10, 6, "Bye"]]);
  assert.equal(old.prepare("SELECT hex(content) FROM support_attachments WHERE message_id = 9").pluck().get(), "25504446");
  assert.deepEqual(old.pragma("foreign_key_check"), []);
  const send = old.prepare("INSERT INTO support_messages (chat_id, sender, body) VALUES (?, ?, 'x')");
  send.run(4, "bot");
  assert.throws(() => send.run(4, "agent"), /unassigned agent/);
  assert.throws(() => send.run(6, "bot"), /Closed conversation/);
});
