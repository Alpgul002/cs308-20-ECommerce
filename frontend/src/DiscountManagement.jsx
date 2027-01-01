import { useEffect, useRef, useState } from "react";
import { formatPrice } from "./cart.js";
import { applyDiscount, discountWritesEnabled } from "./discountApi.js";

export function discountedCents(cents, percent) {
  return Math.floor((cents * (100 - percent) + 50) / 100);
}

export default function DiscountManagement({ products, onRefresh, onAccessError }) {
  const [selected, setSelected] = useState([]);
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  const percent = /^[1-9][0-9]?$/.test(rate) ? Number(rate) : null;
  const items = products.filter((product) => selected.includes(product.id));
  const invalidPrice = percent && items.some(({ priceCents }) => {
    const next = discountedCents(priceCents, percent);
    return next < 1 || next >= priceCents;
  });
  const canApply = discountWritesEnabled && percent && items.length > 0 && !invalidPrice &&
    items.every((product) => product.discount === null) && !busy && !error;

  async function submit(event) {
    event.preventDefault();
    if (!canApply || pending.current) return;
    if (!window.confirm(`Apply ${percent}% off to ${items.length} selected product(s) at the previewed prices?`)) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await applyDiscount(percent, items, controller.signal);
      if (!controller.signal.aborted) onRefresh(true);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(failure.status)) return onAccessError(failure.status);
      setError(failure.status === 409 ? "A price or discount has changed." : "Could not confirm the discount.");
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <details className="discount-panel">
      <summary>Manage discounts</summary>
      {!products.length ? <p>No products available.</p> : <form onSubmit={submit}>
        {!discountWritesEnabled && <p>Preview only. Discounts cannot be applied yet.</p>}
        <label>Discount percentage
          <input inputMode="numeric" placeholder="1–99" value={rate} disabled={busy}
            aria-invalid={Boolean(rate && !percent)} onChange={(event) => setRate(event.target.value)} />
        </label>
        {rate && !percent && <p role="alert">Enter a whole percentage from 1 to 99.</p>}
        <ul>
          {products.map(({ id, name, priceCents, discount }) => {
            const checked = selected.includes(id);
            const next = percent && checked ? discountedCents(priceCents, percent) : null;
            return (
              <li key={id}>
                <label>
                  <input type="checkbox" checked={checked} disabled={busy || Boolean(discount)}
                    onChange={() => setSelected((ids) => ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id])} />
                  {name}
                </label>
                <span>Current {formatPrice(priceCents)}</span>
                {discount && <strong>{discount.percent}% off · originally {formatPrice(discount.originalPriceCents)}</strong>}
                {next !== null && <strong>Preview {formatPrice(next)} · Save {formatPrice(priceCents - next)}</strong>}
              </li>
            );
          })}
        </ul>
        {invalidPrice && <p role="alert">Each price must decrease and remain at least $0.01.</p>}
        {error && <p role="alert">{error} <button type="button" className="outline-button" onClick={() => onRefresh(false)}>Reload prices</button></p>}
        <button className="primary-button" disabled={!canApply}>{busy ? "Applying…" : "Apply discount"}</button>
      </form>}
    </details>
  );
}
