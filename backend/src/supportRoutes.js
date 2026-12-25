import { createHash, randomBytes } from "node:crypto";
import { Router, raw } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { ROLES } from "./auth.js";
import { HttpError } from "./errors.js";
import { SUPPORT_COOKIE, requireRole } from "./middleware.js";
import {
  agentView, claimChat, closeAsAgent, closeAsCustomer, currentChat, customerView, listForAgent,
  readBody, readFile, sendAsAgent, sendAsCustomer
} from "./support.js";
import { MAX_FILE_BYTES, readUpload } from "./supportFiles.js";

const COOKIE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const hash = (token) => createHash("sha256").update(token).digest("hex");

export function guestChatHash(req) {
  const token = req.cookies?.[SUPPORT_COOKIE];
  return typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? hash(token) : null;
}

function ownerOf(req) {
  if (req.user) return { userId: req.user.id };
  const guestHash = guestChatHash(req);
  return guestHash ? { guestHash } : null;
}

function idFrom(value) {
  if (!/^[1-9][0-9]{0,9}$/.test(value)) throw new HttpError(404, "Not found.");
  return Number(value);
}

/**
 * PDF item 13. Changes travel over Server-Sent Events: the stream only says that something
 * changed and the page then reads it through the normal routes, which check access every time.
 * `events` lives in this process, so all browsers must be served by one API process.
 */
export function createSupportRouter(db, { cookieSecure, supportLimit, supportFileLimit, events }) {
  const router = Router();
  const agentOnly = requireRole(ROLES.SUPPORT_AGENT);
  const upload = raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES });
  const fileFrom = (req) => readUpload(req.body, req.get("x-file-name"));

  function announce(chatId) {
    events.emit(`chat:${chatId}`);
    events.emit("agents");
  }

  function stream(topic, _req, res) {
    res.set({ "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const notify = () => res.write("data: changed\n\n");
    // The first event makes a page that just reconnected read what it missed.
    notify();
    events.on(topic, notify);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 25000).unref();
    res.on("close", () => {
      clearInterval(heartbeat);
      events.off(topic, notify);
    });
  }

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // ---- Customers and guests ----

  const customerSide = Router();
  customerSide.use((req, _res, next) => {
    if (req.user && req.user.role !== ROLES.CUSTOMER) throw new HttpError(403, "Staff accounts cannot open customer chats.");
    next();
  });
  const limiter = (windowMs, limit, error) => rateLimit({
    windowMs, limit, message: { error }, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip))
  });
  const sendLimiter = limiter(60 * 1000, supportLimit, "You are sending messages too quickly. Please wait a minute.");
  // Anyone can upload without an account, so this keeps one visitor from filling the disk.
  const fileLimiter = limiter(60 * 60 * 1000, supportFileLimit, "You have sent many files. Please try again in an hour.");

  function send(req, res, message) {
    let owner = ownerOf(req);
    if (!owner) {
      const token = randomBytes(32).toString("hex");
      owner = { guestHash: hash(token) };
      res.cookie(SUPPORT_COOKIE, token, {
        httpOnly: true, sameSite: "lax", secure: cookieSecure, path: "/", maxAge: COOKIE_AGE_MS
      });
    }
    const chat = sendAsCustomer(db, owner, message);
    announce(chat.id);
    res.status(201).json({ chat: customerView(db, chat) });
  }

  customerSide.get("/", (req, res) => {
    res.json({ chat: customerView(db, currentChat(db, ownerOf(req))) });
  });
  customerSide.post("/messages", sendLimiter, (req, res) => send(req, res, { body: readBody(req.body?.body) }));
  customerSide.post("/files", sendLimiter, fileLimiter, upload, (req, res) => send(req, res, { file: fileFrom(req) }));
  customerSide.post("/close", (req, res) => {
    const chat = closeAsCustomer(db, ownerOf(req));
    announce(chat.id);
    res.json({ chat: customerView(db, chat) });
  });
  customerSide.get("/events", (req, res) => {
    const chat = currentChat(db, ownerOf(req));
    if (!chat) throw new HttpError(404, "There is no open chat.");
    stream(`chat:${chat.id}`, req, res);
  });
  router.use("/chat", customerSide);

  // ---- Agents ----

  router.get("/chats", agentOnly, (req, res) => res.json(listForAgent(db, req.user.id)));
  router.get("/events", agentOnly, (req, res) => stream("agents", req, res));
  router.get("/chats/:id", agentOnly, (req, res) => {
    res.json({ chat: agentView(db, idFrom(req.params.id), req.user.id) });
  });

  function agentAction(status, act) {
    return (req, res) => {
      const id = idFrom(req.params.id);
      act(id, req);
      announce(id);
      res.status(status).json({ chat: agentView(db, id, req.user.id) });
    };
  }
  router.post("/chats/:id/claim", agentOnly, agentAction(200, (id, req) => claimChat(db, id, req.user)));
  router.post("/chats/:id/messages", agentOnly, agentAction(201, (id, req) =>
    sendAsAgent(db, id, req.user.id, { body: readBody(req.body?.body) })));
  router.post("/chats/:id/files", agentOnly, upload, agentAction(201, (id, req) =>
    sendAsAgent(db, id, req.user.id, { file: fileFrom(req) })));
  router.post("/chats/:id/close", agentOnly, agentAction(200, (id, req) => closeAsAgent(db, id, req.user.id)));

  // ---- Files, for both sides ----

  router.get("/files/:id", (req, res) => {
    const agentId = req.user?.role === ROLES.SUPPORT_AGENT ? req.user.id : null;
    const file = readFile(db, idFrom(req.params.id), { owner: ownerOf(req), agentId });
    // A PDF can carry scripts, so it is downloaded instead of opened inside the shop.
    if (file.mediaType === "application/pdf") res.attachment(file.name);
    res.set("Content-Security-Policy", "default-src 'none'; sandbox");
    res.type(file.mediaType).set("Accept-Ranges", "bytes");
    // Safari plays a video only when it can ask for it in parts.
    const size = file.content.length;
    const range = req.range(size, { combine: true });
    if (range === -1) return res.status(416).set("Content-Range", `bytes */${size}`).end();
    if (range?.type !== "bytes" || range.length !== 1) return res.send(file.content);
    const [{ start, end }] = range;
    res.status(206).set("Content-Range", `bytes ${start}-${end}/${size}`).send(file.content.subarray(start, end + 1));
  });

  return router;
}
