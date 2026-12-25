import { issueLink, verifyEmail, resetPassword, changePassword } from "./accountSecurity.js";
import { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import {
  ROLES, authenticate, createSession, deleteSession, normalizeEmail, purgeExpiredSessions,
  registerCustomer, validateLogin, validateRegistration
} from "./auth.js";
import { HttpError } from "./errors.js";
import { mergeGuestCart } from "./cartRoutes.js";
import { GUEST_CART_COOKIE, SESSION_COOKIE, SUPPORT_COOKIE, requireAuth } from "./middleware.js";
import { adoptGuestChat } from "./support.js";
import { guestChatHash } from "./supportRoutes.js";

export function createAuthRouter(db, {
  bcryptRounds, cookieSecure, loginLimit, loginIpLimit, registerLimit, supportEvents, sendAccountMail
}) {
  const router = Router();
  const cookieOptions = { httpOnly: true, sameSite: "lax", secure: cookieSecure, path: "/" };

  // Failed attempts only, counted per IP across all emails, so one client cannot try a
  // password against many accounts (password spraying). It is higher than the per-email
  // limit below, so a few typos on a shared network do not lock everyone out.
  const loginIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginIpLimit,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(req.ip),
    message: { error: "Too many sign-in attempts. Please try again later." }
  });
  // Failed attempts only, counted per IP + email: one person's typos cannot lock out others.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginLimit,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${normalizeEmail(req.body?.email)}`,
    message: { error: "Too many sign-in attempts. Please try again later." }
  });
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: registerLimit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many sign-up attempts. Please try again later." }
  });

  // A new token on every sign-in, and the old one is revoked, so a token planted
  // before login (session fixation) is never upgraded to a signed-in session.
  function startSession(req, res, { id: userId, role }) {
    const previous = req.cookies?.[SESSION_COOKIE];
    const guestChat = role === ROLES.CUSTOMER ? guestChatHash(req) : null;
    const { token, expiresAt, adjustments, chats } = db.transaction(() => {
      if (typeof previous === "string") deleteSession(db, previous);
      purgeExpiredSessions(db);
      const adjustments = mergeGuestCart(db, req, userId);
      const chats = guestChat ? adoptGuestChat(db, guestChat, userId) : [];
      return { ...createSession(db, userId), adjustments, chats };
    }).immediate();
    if (req.cookies?.[GUEST_CART_COOKIE]) res.clearCookie(GUEST_CART_COOKIE, cookieOptions);
    if (guestChat) res.clearCookie(SUPPORT_COOKIE, cookieOptions);
    for (const id of chats) supportEvents.emit(`chat:${id}`);
    if (chats.length) supportEvents.emit("agents");
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: new Date(expiresAt) });
    return adjustments;
  }

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.post("/register", registerLimiter, async (req, res) => {
    const input = validateRegistration(req.body);
    const user = await registerCustomer(db, input, { rounds: bcryptRounds });
    const cartAdjustments = startSession(req, res, user);
    if (sendAccountMail) {
      // A delivery failure must not roll back a valid registration. Users can resend from their profile.
      void issueLink(db, sendAccountMail, user, "verify").catch(() => {});
    }
    res.status(201).json({ user, cartAdjustments });
  });

  const limiter = (limit, keyGenerator) => rateLimit({
    windowMs: 15 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    message: { error: "Too many requests. Please try again later." }
  });
  const perUser = (req) => String(req.user.id);
  const perEmail = (req) => normalizeEmail(req.body?.email).slice(0, 254) || "empty";
  function requireMail(_req, _res, next) {
    if (!sendAccountMail) throw new HttpError(503, "Account email is unavailable. Please try again later.");
    next();
  }

  router.post("/forgot-password", limiter(20), limiter(3, perEmail), requireMail, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, "Enter a valid email address.");
    }
    const user = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email);
    if (user) void issueLink(db, sendAccountMail, user, "reset").catch(() => {});
    res.status(202).json({ ok: true });
  });

  router.post("/resend-verification", requireAuth, limiter(3, perUser), requireMail, async (req, res) => {
    if (!req.user.emailVerified) await issueLink(db, sendAccountMail, req.user, "verify");
    res.status(202).json({ ok: true });
  });

  router.post("/verify-email", limiter(30), (req, res) => {
    verifyEmail(db, req.body?.token);
    res.json({ ok: true });
  });

  router.post("/reset-password", limiter(15), async (req, res) => {
    await resetPassword(db, req.body ?? {}, bcryptRounds);
    res.json({ ok: true });
  });

  router.post("/change-password", requireAuth, limiter(5, perUser), async (req, res) => {
    await changePassword(db, req.user.id, req.body ?? {}, bcryptRounds);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.json({ ok: true });
  });

  router.post("/login", loginIpLimiter, loginLimiter, async (req, res) => {
    const credentials = validateLogin(req.body);
    const user = await authenticate(db, credentials, { rounds: bcryptRounds });
    // One message for both cases, so the response does not reveal which emails are registered.
    if (!user) throw new HttpError(401, "Invalid email or password.");
    const cartAdjustments = startSession(req, res, user);
    res.json({ user, cartAdjustments });
  });

  // Returns JSON rather than 204 because the frontend's fetchJson always parses the body.
  router.post("/logout", (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string") deleteSession(db, token);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.json({ ok: true });
  });

  router.get("/me", requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
