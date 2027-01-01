import { useEffect, useRef, useState } from "react";
import { returnableItems, returnWindow, returnWritesEnabled, submitReturn } from "./returnRequests.js";
import "./returnRequest.css";

const labels = { requested: "Pending", approved: "Approved", rejected: "Rejected", refunded: "Refunded" };

export default function ReturnRequest({ order, money, onRefresh, onAccessError }) {
  const [quantities, setQuantities] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(null);
  const deadline = Date.parse(order.createdAt) + returnWindow;
  const [expired, setExpired] = useState(() => Date.now() > deadline);
  useEffect(() => {
    let timer;
    function check() {
      const remaining = deadline - Date.now();
      if (remaining < 0) setExpired(true);
      else if (Number.isFinite(remaining)) timer = setTimeout(check, Math.min(remaining + 1, 2147483647));
    }
    check();
    return () => { clearTimeout(timer); pending.current?.abort(); };
  }, [deadline]);

  const lines = returnableItems(order);
  const selected = lines.filter(({ productId }) => quantities[productId] !== undefined);
  const valid = selected.every(({ productId, max }) => {
    const value = quantities[productId];
    return /^[1-9][0-9]*$/.test(value) && Number(value) <= max;
  });
  const cents = selected.reduce((sum, item) => sum + item.unit * Number(quantities[item.productId]), 0);
  const refund = money.format(cents / 100);
  const canSubmit = returnWritesEnabled && valid && selected.length > 0 && !busy && !error;

  async function submit(event) {
    event.preventDefault();
    if (!canSubmit || pending.current) return;
    if (!window.confirm(`Request a return for order #${order.id}? Estimated refund: ${refund}. Subject to approval.`)) return;
    if (Date.now() > deadline) return setExpired(true);
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const items = selected.map(({ productId }) => ({ productId, quantity: Number(quantities[productId]) }));
      await submitReturn(order.id, items, controller.signal);
      if (!controller.signal.aborted) onRefresh();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(failure.status)) return onAccessError(failure.status);
      setError(failure.status === 409 ? "Return eligibility changed." : "Could not confirm your request.");
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="return-request">
      {order.items.map((item) => item.returnInfo?.requests?.map(({ status, quantity }, index) => (
        <p key={item.productId + ":" + index}>{item.name} × {quantity} · {labels[status] ?? "Status unavailable"}</p>
      )))}
      {expired ? <p>The 30-day return period has expired.</p>
        : !lines.length ? <p>No items available for return.</p>
        : <details>
          <summary>{returnWritesEnabled ? "Request a return" : "Preview a return"}</summary>
          <p>Returns are limited to 30 days from purchase.</p>
          {!returnWritesEnabled && <p>Estimate only. Return history and submission are not available yet.</p>}
          <form onSubmit={submit} noValidate>
            {lines.map(({ productId, name, unit, max }) => {
              const checked = quantities[productId] !== undefined;
              return (
                <div className="return-line" key={productId}>
                  <label><input type="checkbox" disabled={busy} checked={checked}
                    onChange={() => setQuantities({ ...quantities, [productId]: checked ? undefined : "1" })} />
                    {name} · {money.format(unit / 100)} each</label>
                  {checked && <label>Qty (max {max})
                    <input type="number" min="1" max={max} step="1" disabled={busy}
                      aria-label={`Return quantity for ${name}`} value={quantities[productId]}
                      onChange={(event) => setQuantities({ ...quantities, [productId]: event.target.value })} />
                  </label>}
                </div>
              );
            })}
            {!valid ? <p role="alert">Enter whole quantities between 1 and the maximum shown.</p>
              : <p aria-live="polite">Estimated refund <strong>{refund}</strong></p>}
            <button type="submit" className="outline-button" disabled={!canSubmit}>{busy ? "Submitting…" : "Submit return"}</button>
          </form>
        </details>}
      {error && <p role="alert">{error} <button className="outline-button" onClick={onRefresh}>Reload orders</button></p>}
    </div>
  );
}
