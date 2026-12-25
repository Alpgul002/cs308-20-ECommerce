const storageKey = (userId) => `orbit.checkout.draft.${userId}`;

export function readCheckoutDraft(userId) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(storageKey(userId)));
    if (typeof draft?.deliveryAddress === "string" && Number.isSafeInteger(draft.totalCents)) return draft;
  } catch { /* An unavailable or invalid draft requires delivery review. */ }
  return null;
}

export function storeCheckoutDraft(userId, draft) {
  try {
    if (!draft) {
      sessionStorage.removeItem(storageKey(userId));
      return;
    }
    // The delivery review supplies these fields before the card form opens.
    const { deliveryAddressId, deliveryAddress, deliveryAddressTitle, invoice, totalCents } = draft;
    sessionStorage.setItem(storageKey(userId), JSON.stringify({
      deliveryAddressId, deliveryAddress, deliveryAddressTitle, invoice, totalCents
    }));
  } catch { /* Checkout can continue using the draft in memory. */ }
}
