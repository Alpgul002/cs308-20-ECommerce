// Per tab and customer. Only the opaque key survives a refresh.
const memory = new Map();
const storageKey = (userId) => `orbit.checkout.attempt.${userId}`;

export function pendingAttempt(userId) {
  try { return sessionStorage.getItem(storageKey(userId)) || memory.get(userId); }
  catch { return memory.get(userId); }
}

export function beginAttempt(userId) {
  const key = pendingAttempt(userId) || crypto.randomUUID();
  memory.set(userId, key);
  try { sessionStorage.setItem(storageKey(userId), key); } catch { /* Memory covers this page. */ }
  return key;
}

export function finishAttempt(userId, key) {
  if (pendingAttempt(userId) !== key) return;
  memory.delete(userId);
  try { sessionStorage.removeItem(storageKey(userId)); } catch { /* Storage may be disabled. */ }
}
