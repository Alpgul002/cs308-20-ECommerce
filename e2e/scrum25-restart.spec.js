import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pay, register } from "./demoHelpers.js";
import { assertInvoiceReceived, openTestInbox } from "./demoMailbox.js";

// Exercise the normal application entry point in a fresh directory, with its own DB and SMTP inbox.
test("E08 restart preserves the cart, paid order, PDF and moderation; a failed email retries once", async ({ playwright }) => {
  test.setTimeout(45000);
  const folder = await mkdtemp(join(tmpdir(), "orbit-demo-restart-"));
  const inbox = await openTestInbox();
  inbox.accepting = false;
  const portProbe = createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise((done) => portProbe.close(done));
  const baseURL = `http://127.0.0.1:${port}`;
  const customer = await playwright.request.newContext({ baseURL });
  const manager = await playwright.request.newContext({ baseURL });
  let server;
  let closed;
  async function start() {
    server = spawn(process.execPath, [resolve("backend/src/server.js")], {
      cwd: folder, stdio: "ignore",
      env: { ...process.env, ...inbox.env, PORT: String(port), DB_FILE: join(folder, "demo.sqlite"),
        NODE_ENV: "test", DEMO_USERS_PASSWORD: "demo-restart-password" }
    });
    closed = once(server, "exit");
    await expect.poll(async () => {
      if (server.exitCode !== null) throw new Error(`Demo API exited with ${server.exitCode}`);
      return (await customer.get("/api/health").catch(() => null))?.status();
    }, { timeout: 10000 }).toBe(200);
  }
  async function stop() {
    if (!server) return;
    server.kill();
    await closed;
    server = null;
  }
  try {
    await start();
    const recipient = await register(customer);
    const staff = { email: "product@orbit.test", password: "demo-restart-password" };
    expect((await manager.post("/api/auth/login", { data: staff })).ok()).toBe(true);
    expect((await customer.put("/api/cart/items/p-107", { data: { quantity: 1 } })).ok()).toBe(true);
    const payment = await pay(customer);
    expect(payment.status()).toBe(201);
    const { order } = await payment.json();
    const root = `/api/orders/${order.id}`;
    for (const status of ["in-transit", "delivered"]) {
      expect((await manager.patch(`/api/deliveries/${order.id}`, { data: { status } })).ok()).toBe(true);
    }
    const feedback = "/api/products/p-107/feedback";
    expect((await customer.put(feedback + "/rating", { data: { value: 5 } })).ok()).toBe(true);
    const review = (await (await customer.post(feedback + "/reviews", { data: { body: "Works after delivery." } })).json()).review;
    expect((await manager.patch(`/api/admin/reviews/${review.id}`, { data: { status: "approved" } })).ok()).toBe(true);
    expect((await customer.put("/api/cart/items/p-105", { data: { quantity: 2 } })).ok()).toBe(true);
    const mail = async () => (await (await customer.get(root + "/invoice/email")).json()).delivery;
    await expect.poll(async () => (await mail()).status).toBe("failed");
    const snapshot = (await (await customer.get(root + "/invoice")).json()).invoice;
    const pdf = await (await customer.get(root + "/invoice.pdf")).body();
    await stop();
    inbox.accepting = true;
    await start();
    expect((await (await customer.get("/api/cart")).json()).items).toEqual([{ productId: "p-105", quantity: 2 }]);
    const { orders } = await (await customer.get("/api/orders")).json();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: order.id, status: "delivered" });
    expect((await (await customer.get(root + "/invoice")).json()).invoice).toEqual(snapshot);
    expect((await (await customer.get(root + "/invoice.pdf")).body()).equals(pdf)).toBe(true);
    const savedFeedback = await (await customer.get(feedback)).json();
    expect(savedFeedback.rating).toMatchObject({ count: 1, average: 5 });
    expect(savedFeedback.reviews.map((entry) => entry.id)).toContain(review.id);
    expect(await mail()).toMatchObject({ status: "failed", attempts: 1 });
    expect((await customer.post(root + "/invoice/email/retry")).status()).toBe(202);
    await assertInvoiceReceived(inbox, recipient.email, snapshot.number, pdf);
    await expect.poll(mail).toMatchObject({ status: "sent", attempts: 2 });
    expect((await customer.post(root + "/invoice/email/retry")).status()).toBe(409);
    expect((await (await customer.get("/api/account/payments")).json()).payments).toHaveLength(1);
    expect((await (await customer.get("/api/orders")).json()).orders).toHaveLength(1);
  } finally {
    await stop();
    await Promise.all([customer.dispose(), manager.dispose(), inbox.close()]);
    await rm(folder, { recursive: true, force: true });
  }
});
