import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import { formatPrice } from "./cart.js";
import { parseUsd, priceRule } from "./productCreation.js";
import "./productCreation.css";

const COPY = {
  stock: { title: "Change stock", save: "Save stock" },
  price: { title: "Change price", save: "Save price" }
};

// One small change to one product. The stock is sent as units added or removed, because
// customers keep buying while this dialog is open and an absolute number would undo their orders.
export default function ProductChangeDialog({ product, field, onCancel, onSaved, onMissing, onUnconfirmed, onAccessError }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const request = useRef(null);
  const [stock, setStock] = useState(product.stock);
  const [direction, setDirection] = useState(1);
  const [value, setValue] = useState(field === "price" ? (product.priceCents / 100).toFixed(2) : "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const units = /^\d{1,7}$/.test(value.trim()) ? Number(value) : 0;
  const nextStock = stock + direction * units;

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    input.current.focus();
    input.current.select();
    return () => {
      request.current?.abort();
      element.close();
    };
  }, []);

  function fail(message) {
    setError(message);
    input.current.focus();
  }

  function cancel() {
    if (request.current) return;
    dialog.current.close();
    onCancel();
  }

  async function save(event) {
    event.preventDefault();
    if (request.current) return;
    let body;
    if (field === "price") {
      const priceCents = parseUsd(value, 1);
      if (priceCents === null) return fail(priceRule(1));
      if (priceCents === product.priceCents) return fail("This is already the price.");
      body = { priceCents };
    } else {
      if (!units) return fail("Enter a whole number of units, at least 1.");
      if (nextStock < 0) return fail(`Only ${stock} in stock, so ${units} cannot be removed.`);
      body = { stockChange: direction * units };
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const { product: saved } = await fetchJson(`/api/products/${encodeURIComponent(product.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal
      });
      if (!controller.signal.aborted) onSaved(saved);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401 || failure.status === 403) return onAccessError(failure);
      if (failure.status === 404) return onMissing();
      // Without an answer the change may already be saved, and sending it again would add the units twice.
      if (!failure.status || failure.status >= 500) return onUnconfirmed();
      request.current = null;
      setPending(false);
      if (failure.code === "insufficient_stock") setStock(failure.details.stock);
      fail(Object.values(failure.fields ?? {})[0] ?? failure.message);
    }
  }

  return (
    <dialog ref={dialog} className="removal-dialog" aria-labelledby="change-title" aria-describedby="change-product"
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}>
      <form noValidate onSubmit={save}>
        <h2 id="change-title">{COPY[field].title}</h2>
        <p id="change-product"><strong>{product.name}</strong> ({product.id}) · {field === "price"
          ? `now ${formatPrice(product.priceCents)}` : `${stock} in stock`}</p>
        <div className={field === "stock" ? "creation-grid" : undefined}>
          {field === "stock" && (
            <div className="creation-field">
              <label htmlFor="change-direction">Action</label>
              <select id="change-direction" disabled={pending} value={direction} onChange={(e) => setDirection(Number(e.target.value))}>
                <option value={1}>Add units</option>
                <option value={-1}>Remove units</option>
              </select>
            </div>
          )}
          <div className="creation-field">
            <label htmlFor="change-value">{field === "price" ? "New price (USD)" : "Units"}</label>
            <input id="change-value" ref={input} inputMode={field === "price" ? "decimal" : "numeric"} autoComplete="off"
              disabled={pending} value={value} aria-invalid={Boolean(error)} aria-describedby={error ? "change-error" : undefined}
              onChange={(e) => { setValue(e.target.value); setError(""); }} />
          </div>
        </div>
        {field === "stock"
          ? units > 0 && nextStock >= 0 && <p className="change-result" role="status">New stock: <strong>{nextStock}</strong></p>
          : <p className="change-result">Orders already placed keep the price they were bought at.</p>}
        {error && <p id="change-error" role="alert">{error}</p>}
        <div className="removal-actions">
          <button type="button" className="outline-button" disabled={pending} onClick={cancel}>Cancel</button>
          <button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : COPY[field].save}</button>
        </div>
      </form>
    </dialog>
  );
}
