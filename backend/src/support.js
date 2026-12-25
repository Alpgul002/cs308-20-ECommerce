import { getUserById } from "./auth.js";
import { HttpError } from "./errors.js";
import { listOrdersForUser } from "./orders.js";
import { GOT_FILE, botReply } from "./supportBot.js";

const MAX_BODY = 2000;
const MAX_FILES = 20;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

const CHAT = `
  SELECT c.id, c.user_id AS userId, c.status, c.agent_id AS agentId, a.name AS agentName,
         c.created_at AS createdAt, c.requested_at AS requestedAt, c.closed_at AS closedAt
  FROM support_chats c LEFT JOIN users a ON a.id = c.agent_id
`;

// An owner is { userId } for an account or { guestHash } for a guest cookie; null has no chat yet.
const ownerColumn = (owner) => (owner.userId ? "c.user_id" : "c.guest_hash");
const ownerValue = (owner) => owner.userId ?? owner.guestHash;

function openChat(db, owner) {
  return db.prepare(`${CHAT} WHERE ${ownerColumn(owner)} = ? AND c.status <> 'closed'`).get(ownerValue(owner));
}

// The conversation the customer sees. One that just ended stays readable for a day.
export function currentChat(db, owner) {
  if (!owner) return null;
  return db.prepare(`
    ${CHAT} WHERE ${ownerColumn(owner)} = ?
      AND (c.status <> 'closed' OR c.closed_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day'))
    ORDER BY c.id DESC LIMIT 1
  `).get(ownerValue(owner)) ?? null;
}

function readMessages(db, chatId) {
  return db.prepare(`
    SELECT m.id, m.sender, m.body, m.created_at AS createdAt,
           f.id AS fileId, f.file_name AS fileName, f.media_type AS mediaType, length(f.content) AS size
    FROM support_messages m LEFT JOIN support_attachments f ON f.message_id = m.id
    WHERE m.chat_id = ? ORDER BY m.id
  `).all(chatId).map(({ fileId, fileName, mediaType, size, ...message }) => ({
    ...message, file: fileId ? { id: fileId, name: fileName, mediaType, size } : null
  }));
}

// What the customer gets: no account or agent IDs.
export function customerView(db, chat) {
  if (!chat) return null;
  const { id, status, agentName } = chat;
  return { id, status, agentName, messages: readMessages(db, id) };
}

function addMessage(db, chatId, sender, { body = "", file }) {
  const { lastInsertRowid } = db.prepare("INSERT INTO support_messages (chat_id, sender, body) VALUES (?, ?, ?)")
    .run(chatId, sender, body);
  if (!file) return;
  const { files } = db.prepare(`
    SELECT COUNT(*) AS files FROM support_attachments f JOIN support_messages m ON m.id = f.message_id WHERE m.chat_id = ?
  `).get(chatId);
  if (files >= MAX_FILES) throw new HttpError(409, `A chat can hold up to ${MAX_FILES} files.`);
  db.prepare("INSERT INTO support_attachments (message_id, file_name, media_type, content) VALUES (?, ?, ?, ?)")
    .run(lastInsertRowid, file.name, file.mediaType, file.content);
}

export function readBody(value) {
  const body = typeof value === "string" ? value.trim() : "";
  if (!body || body.length > MAX_BODY) {
    throw new HttpError(400, `Write a message of 1 to ${MAX_BODY} characters.`);
  }
  return body;
}

function startChat(db, owner) {
  // A guest's cookie lasts 30 days, so nobody can reach an older guest chat any more.
  if (owner.guestHash) {
    db.prepare(`
      DELETE FROM support_chats WHERE guest_hash IS NOT NULL AND status IN ('bot', 'closed')
        AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')
    `).run();
  }
  db.prepare("INSERT INTO support_chats (user_id, guest_hash) VALUES (?, ?)").run(owner.userId ?? null, owner.guestHash ?? null);
  return openChat(db, owner);
}

/** Saves a customer's message and, until an agent is asked for, the bot's answer to it. */
export function sendAsCustomer(db, owner, message) {
  return db.transaction(() => {
    const chat = openChat(db, owner) ?? startChat(db, owner);
    addMessage(db, chat.id, "customer", message);
    if (chat.status === "bot") {
      const { body, handoff } = message.file
        ? { body: GOT_FILE, handoff: false }
        : botReply(db, { userId: owner.userId, text: message.body });
      addMessage(db, chat.id, "bot", { body });
      if (handoff) {
        db.prepare(`UPDATE support_chats SET status = 'waiting', requested_at = ${NOW} WHERE id = ?`).run(chat.id);
      }
    }
    return openChat(db, owner);
  }).immediate();
}

function close(db, chatId) {
  db.prepare(`UPDATE support_chats SET status = 'closed', closed_at = ${NOW} WHERE id = ?`).run(chatId);
}

export function closeAsCustomer(db, owner) {
  return db.transaction(() => {
    const chat = owner && openChat(db, owner);
    if (!chat) throw new HttpError(404, "There is no open chat.");
    close(db, chat.id);
    return currentChat(db, owner);
  }).immediate();
}

/**
 * Signing in links a guest's conversation to the account, so an agent sees the orders. An account
 * has one open chat: the one that got further stays, so nobody loses a live agent by signing in.
 * Must run inside the sign-in transaction. Returns the IDs of the chats that changed.
 */
export function adoptGuestChat(db, guestHash, userId) {
  const guest = openChat(db, { guestHash });
  if (!guest) return [];
  const account = openChat(db, { userId });
  const progress = ["bot", "waiting", "active"];
  if (account && progress.indexOf(account.status) > progress.indexOf(guest.status)) {
    close(db, guest.id);
    return [guest.id];
  }
  if (account) close(db, account.id);
  db.prepare("UPDATE support_chats SET user_id = ?, guest_hash = NULL WHERE id = ?").run(userId, guest.id);
  return account ? [guest.id, account.id] : [guest.id];
}

// ---- Agents -------------------------------------------------------------------------------

// The queue, longest wait first, and the agent's own open chats.
export function listForAgent(db, agentId) {
  const rows = db.prepare(`
    SELECT c.id, c.status, c.requested_at AS requestedAt, COALESCE(u.name, 'Guest') AS customerName,
           u.id IS NOT NULL AS hasAccount, m.sender AS lastSender, m.body AS lastBody, f.file_name AS lastFile
    FROM support_chats c LEFT JOIN users u ON u.id = c.user_id
    JOIN support_messages m ON m.id = (SELECT MAX(id) FROM support_messages WHERE chat_id = c.id AND sender <> 'bot')
    LEFT JOIN support_attachments f ON f.message_id = m.id
    WHERE c.status = 'waiting' OR (c.status = 'active' AND c.agent_id = ?)
    ORDER BY c.requested_at, c.id
  `).all(agentId).map(({ hasAccount, lastSender, lastBody, lastFile, ...chat }) => ({
    ...chat, hasAccount: Boolean(hasAccount), lastMessage: lastBody || lastFile, needsReply: lastSender === "customer"
  }));
  return { waiting: rows.filter((c) => c.status === "waiting"), active: rows.filter((c) => c.status === "active") };
}

// Guarded update: of two agents who click at once, exactly one gets the chat.
export function claimChat(db, chatId, agent) {
  db.transaction(() => {
    const { changes } = db.prepare(
      "UPDATE support_chats SET status = 'active', agent_id = ? WHERE id = ? AND status = 'waiting'"
    ).run(agent.id, chatId);
    if (!changes) throw new HttpError(409, "This chat is no longer waiting. Another agent may have taken it.");
    addMessage(db, chatId, "bot", { body: `${agent.name} from support joined the chat.` });
  }).immediate();
}

function agentChat(db, chatId, agentId) {
  const chat = db.prepare(`${CHAT} WHERE c.id = ? AND c.agent_id = ?`).get(chatId, agentId);
  if (!chat) throw new HttpError(404, "Chat not found.");
  return chat;
}

function openAgentChat(db, chatId, agentId) {
  const chat = agentChat(db, chatId, agentId);
  if (chat.status !== "active") throw new HttpError(409, "This chat has ended.");
  return chat;
}

export function sendAsAgent(db, chatId, agentId, message) {
  db.transaction(() => {
    openAgentChat(db, chatId, agentId);
    addMessage(db, chatId, "agent", message);
  }).immediate();
}

export function closeAsAgent(db, chatId, agentId) {
  db.transaction(() => {
    openAgentChat(db, chatId, agentId);
    close(db, chatId);
  }).immediate();
}

// PDF item 13: a signed-in customer's profile, bag, orders and wish list are linked to the chat.
function customerContext(db, userId) {
  const { name, email, homeAddress } = getUserById(db, userId);
  const cart = db.prepare(`
    SELECT p.id AS productId, p.name, ci.quantity FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
    JOIN products p ON p.id = ci.product_id WHERE c.user_id = ? ORDER BY ci.rowid
  `).all(userId);
  const wishlist = db.prepare(`
    SELECT p.id AS productId, p.name FROM wishlist_items w JOIN products p ON p.id = w.product_id
    WHERE w.user_id = ? AND p.deleted_at IS NULL ORDER BY w.created_at DESC
  `).all(userId);
  const orders = listOrdersForUser(db, userId).slice(0, 10).map((order) => ({
    id: order.id, status: order.status, createdAt: order.createdAt, totalCents: order.totalCents, currency: order.currency,
    items: order.items.map((item) => ({ productId: item.productId, name: item.name, quantity: item.quantity }))
  }));
  return { name, email, homeAddress, cart, wishlist, orders };
}

// Only the agent who took the chat can read it, and customer details only while it is open.
export function agentView(db, chatId, agentId) {
  const { id, status, userId } = agentChat(db, chatId, agentId);
  return {
    id, status, messages: readMessages(db, id),
    customer: userId && status === "active" ? customerContext(db, userId) : null
  };
}

// A file belongs to the two people in its chat.
export function readFile(db, fileId, { owner, agentId }) {
  const file = db.prepare(`
    SELECT f.file_name AS name, f.media_type AS mediaType, f.content,
           c.user_id AS userId, c.guest_hash AS guestHash, c.agent_id AS agentId
    FROM support_attachments f JOIN support_messages m ON m.id = f.message_id JOIN support_chats c ON c.id = m.chat_id
    WHERE f.id = ?
  `).get(fileId);
  const allowed = file && (agentId ? file.agentId === agentId
    : owner && (owner.userId ? file.userId === owner.userId : file.guestHash === owner.guestHash));
  if (!allowed) throw new HttpError(404, "File not found.");
  return file;
}
