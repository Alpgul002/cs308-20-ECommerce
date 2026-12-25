import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { hashPassword, hashToken } from "../src/auth.js";
import { createAccountMailer } from "../src/accountEmail.js";
import { createTestApp, signUpCustomer, validCustomer } from "../test-support/helpers.js";

const { email, password } = validCustomer();
const newPassword = "Apple grove 92, spring!";
const forgot = "/api/auth/forgot-password";
const reset = "/api/auth/reset-password";
const change = "/api/auth/change-password";
const verify = "/api/auth/verify-email";
const resend = "/api/auth/resend-verification";

async function setup(t) {
  const inbox = [];
  const { db, app } = createTestApp({ sendAccountMail: (mail) => { inbox.push(mail); } });
  t.after(() => db.close());
  const buyer = await signUpCustomer(app);
  const visitor = request(app);
  return { db, app, buyer, inbox, visitor };
}

test("verify only the addressed account, never return the secret, and invalidate the previous link on resend", async (t) => {
  const { db, buyer, visitor, inbox } = await setup(t);
  const first = inbox[0];
  assert.equal(first.recipient, email);
  assert.equal(first.purpose, "verify");
  assert.equal((await buyer.get("/api/auth/me")).body.user.emailVerified, false);
  assert.equal(db.prepare("SELECT token_hash FROM account_links").pluck().get(), hashToken(first.token));
  assert.equal(db.serialize().includes(Buffer.from(first.token)), false);
  await visitor.post(resend).expect(401);
  await buyer.post(resend).expect(202, { ok: true });
  await visitor.post(verify).send({ token: first.token }).expect(400);
  const token = inbox.at(-1).token;
  await visitor.post(reset).send({ token, newPassword }).expect(400);
  await visitor.post(verify).send({ token }).expect(200);
  await visitor.post(verify).send({ token }).expect(400);
  assert.equal((await buyer.get("/api/auth/me")).body.user.emailVerified, true);
  await buyer.post(resend).expect(202);
  assert.equal(inbox.length, 2);
  db.exec("UPDATE users SET email = 'different@example.test'");
  assert.equal((await buyer.get("/api/auth/me")).body.user.emailVerified, false);
});

test("recovery conceals account existence, validates passwords and consumes a link only once under concurrency", async (t) => {
  const { db, buyer, visitor, inbox } = await setup(t);
  const unknown = await visitor.post(forgot).send({ email: "unknown@example.test" }).expect(202);
  const known = await visitor.post(forgot).send({ email: email.toUpperCase() }).expect(202);
  assert.deepEqual(known.body, unknown.body);
  assert.deepEqual(known.body, { ok: true });
  assert.equal(inbox.length, 2);
  const { token, purpose } = inbox[1];
  assert.equal(purpose, "reset");
  assert.equal(db.serialize().includes(Buffer.from(token)), false);
  await visitor.post(verify).send({ token }).expect(400);
  await visitor.post(reset).send({ token, newPassword: "password" }).expect(400);
  await buyer.get("/api/auth/me").expect(200);
  const outcomes = await Promise.all([1, 2].map(() => visitor.post(reset).send({ token, newPassword })));
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 400]);
  await buyer.get("/api/auth/me").expect(401);
  await visitor.post("/api/auth/login").send({ email, password }).expect(401);
  await visitor.post("/api/auth/login").send({ email, password: newPassword }).expect(200);
});

test("expired links, unknown tokens and reset flooding are rejected", async (t) => {
  const { db, buyer, visitor, inbox } = await setup(t);
  await visitor.post(forgot).send({ email }).expect(202);
  const token = inbox.at(-1).token;
  await visitor.post(forgot).send({ email }).expect(202);
  await visitor.post(reset).send({ token, newPassword }).expect(400);
  db.exec("UPDATE account_links SET expires_at = 1");
  await visitor.post(verify).send({ token: inbox[0].token }).expect(400);
  await visitor.post(reset).send({ token: inbox.at(-1).token, newPassword }).expect(400);
  await visitor.post(reset).send({ token: [], newPassword }).expect(400);
  await visitor.post(forgot).send({ email }).expect(202);
  await visitor.post(forgot).send({ email: email.toUpperCase() }).expect(429);
  await buyer.get("/api/auth/me").expect(200);
});

test("changing requires the current password and invalidates sessions and outstanding recovery links", async (t) => {
  const { db, app, buyer, visitor, inbox } = await setup(t);
  const other = request.agent(app);
  await other.post("/api/auth/login").send({ email, password }).expect(200);
  await visitor.post(forgot).send({ email }).expect(202);
  const token = inbox.at(-1).token;
  await visitor.post(change).send({ currentPassword: password, newPassword }).expect(401);
  await buyer.post(change).send({ currentPassword: "incorrect", newPassword }).expect(400);
  await buyer.post(change).send({ currentPassword: password, newPassword: "12345678" }).expect(400);
  await buyer.post(change).send({ currentPassword: password, newPassword: password }).expect(400);
  await buyer.post(change).send({ currentPassword: password, newPassword }).expect(200);
  assert.equal(db.prepare("SELECT count(*) FROM sessions").pluck().get(), 0);
  await other.get("/api/auth/me").expect(401);
  await buyer.get("/api/auth/me").expect(401);
  await visitor.post(reset).send({ token, newPassword: password }).expect(400);
  await visitor.post("/api/auth/login").send({ email, password: newPassword }).expect(200);
});

test("legacy passwords still allow login and upgrading. Unconfigured SMTP never exposes links", async (t) => {
  const { db, app } = createTestApp();
  t.after(() => db.close());
  const buyer = await signUpCustomer(app);
  db.prepare("UPDATE users SET password_hash = ?").run(await hashPassword("12345678", 4));
  await buyer.post("/api/auth/login").send({ email, password: "12345678" }).expect(200);
  await buyer.post(change).send({ currentPassword: "12345678", newPassword }).expect(200);
  await request(app).post(forgot).send({ email }).expect(503);
  assert.equal(db.prepare("SELECT count(*) FROM account_links").pluck().get(), 0);
  assert.throws(() => createAccountMailer({ NODE_ENV: "production", SMTP_FROM: "test@example.test",
    SMTP_HOST: "smtp.example.test", STORE_URL: "http://example.test" }), /HTTPS/);
});
