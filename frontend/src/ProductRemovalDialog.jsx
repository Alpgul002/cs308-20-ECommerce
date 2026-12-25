import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";

export default function ProductRemovalDialog({ product, onCancel, onResult, onAccessError }) {
  const dialog = useRef(null);
  const request = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    element.querySelector("button").focus();
    return () => {
      request.current?.abort();
      element.close();
    };
  }, []);

  function cancel() {
    if (request.current) return;
    dialog.current.close();
    onCancel();
  }

  async function confirm() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const result = await fetchJson(`/api/products/${encodeURIComponent(product.id)}`, {
        method: "DELETE", signal: controller.signal
      });
      if (controller.signal.aborted) return;
      if (result.deleted !== true || result.id !== product.id) {
        throw new Error("Removal could not be confirmed. Check inventory before retrying.");
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 404) return onResult(false);
      if (failure.status === 401 || failure.status === 403) return onAccessError(failure);
      request.current = null;
      setPending(false);
      setError(failure.message);
      return;
    }
    onResult(true);
  }

  return (
    <dialog ref={dialog} className="removal-dialog" aria-labelledby="removal-title"
      aria-describedby="removal-product removal-impact" onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}>
      <h2 id="removal-title">Remove product?</h2>
      <p id="removal-product"><strong>{product.name}</strong> ({product.id})</p>
      <p id="removal-impact">This hides the product from inventory and the storefront.
        Customers can’t buy it, even if it’s already in their bag. Past orders and invoices stay available.</p>
      {error && <p role="alert">{error}</p>}
      <div className="removal-actions">
        <button type="button" className="outline-button" disabled={pending} onClick={cancel}>Cancel</button>
        <button type="button" className="remove-product" disabled={pending} onClick={confirm}>
          {pending ? "Removing…" : "Confirm removal"}
        </button>
      </div>
    </dialog>
  );
}
