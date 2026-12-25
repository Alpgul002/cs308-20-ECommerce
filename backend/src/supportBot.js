import { getProducts } from "./catalog.js";
import { listOrdersForUser } from "./orders.js";

// The bot answers from fixed rules and the shop's own data. It uses no outside service, so it
// costs nothing, works offline and never makes up an answer. Anything else goes to an agent.
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const ASK_AGENT = "Write “agent” if you want to talk to a person.";
const PROGRESS = {
  processing: "is being prepared",
  "in-transit": "is on its way to you",
  delivered: "was delivered",
  cancelled: "was cancelled and refunded"
};

// Returns the customer's orders the message is about, or a sentence saying why there are none.
function findOrders(db, userId, text) {
  if (!userId) return { problem: "Sign in to your account and I can look up your orders." };
  const orders = listOrdersForUser(db, userId);
  if (!orders.length) return { problem: "You haven't placed any orders yet." };
  const number = text.match(/(?:#|\border\s*(?:number|no\.?)?\s*)(\d{1,9})\b/)?.[1];
  if (!number) return { orders };
  const order = orders.find(({ id }) => id === Number(number));
  return order ? { orders: [order] } : { problem: `I can't find order #${number} in your account.` };
}

function orderStatus(db, userId, text) {
  const { orders, problem } = findOrders(db, userId, text);
  if (problem) return problem;
  const lines = orders.slice(0, 3).map(({ id, status }) => `Order #${id} ${PROGRESS[status]}.`);
  if (orders.length > 3) lines.push("Your older orders are under My orders.");
  return lines.join("\n");
}

function cancellation(db, userId, text) {
  const { orders, problem } = findOrders(db, userId, text);
  const rule = "An order can be cancelled until it ships.";
  if (problem) return `${rule} ${problem}`;
  const open = orders.filter(({ status }) => status === "processing");
  if (open.length) {
    const names = open.slice(0, 3).map(({ id }) => `#${id}`).join(", ");
    return `${rule} You can still cancel ${names}: open My orders and press Cancel order. The payment is refunded.`;
  }
  if (orders.length > 1) return `${rule} None of your orders can be cancelled now.`;
  return `${rule} Order #${orders[0].id} ${PROGRESS[orders[0].status]}, so it can't be cancelled.`;
}

// Matches words of the product name, so "is the mouse in stock?" finds "Precision Mouse".
function productAnswer(db, text) {
  const words = new Set(text.match(/[a-z0-9]{3,}/g));
  const scored = getProducts(db)
    .map((product) => ({
      product, score: product.name.toLowerCase().split(/\s+/).filter((word) => words.has(word)).length
    }))
    .filter(({ score }) => score);
  if (!scored.length) return null;
  const best = Math.max(...scored.map(({ score }) => score));
  return scored.filter(({ score }) => score === best).slice(0, 3).map(({ product }) =>
    `${product.name}: ${money.format(product.priceCents / 100)}, ${product.stock ? `${product.stock} in stock` : "sold out"}.`
  ).join("\n");
}

// The first matching rule answers, so the more specific questions come first.
const RULES = [
  [/\bcancel/, cancellation],
  [/\b(returns?|returning|refunds?|money back|send (it|this) back|exchange)\b/, () =>
    `A delivered order can be returned within 30 days of purchase, at the price you paid. ${ASK_AGENT}`],
  [/\b(invoices?|receipts?|bill)\b/, () =>
    "Open My orders and press View invoice to read it or download the PDF. We also email it to your account address after payment."],
  [/\b(my orders?|order\s*(number|no\.?)?\s*#?\d+|where|track\w*|deliver\w*|ship\w*|arriv\w*|package|parcel)\b/, orderStatus],
  [/\b(pay\w*|cards?|declined)\b/, () =>
    "You pay by card at checkout. If the card is declined, nothing is charged and your bag stays as it is."],
  [/./, (db, _userId, text) => productAnswer(db, text)],
  [/\b(hi|hello|hey|good (morning|afternoon|evening))\b/, () => "Hello! What can I help you with?"],
  [/\b(thanks?|thank you)\b/, () => "You're welcome! Is there anything else?"]
];

const WANTS_AGENT = /\b(agents?|humans?|person|people|representative|operator|someone|somebody)\b/;

export const HANDOFF = "I'm passing you to our support team. An agent will join this chat, and you can keep writing meanwhile.";
export const GOT_FILE = `I can't open files, but our support team can. ${ASK_AGENT}`;

/** Returns the bot's reply and whether the customer goes to the agent queue. */
export function botReply(db, { userId, text }) {
  const question = text.toLowerCase();
  if (WANTS_AGENT.test(question)) return { body: HANDOFF, handoff: true };
  for (const [pattern, answer] of RULES) {
    const body = pattern.test(question) && answer(db, userId, question);
    if (body) return { body, handoff: false };
  }
  return {
    body: `Sorry, I didn't understand that. I can help with orders, cancellations, returns, invoices, payment and products. ${ASK_AGENT}`,
    handoff: false
  };
}
