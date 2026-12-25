import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import "./inventory.css";

export default function CancelOrderDialog({ order, total, onClose, onResult, onSignIn }) {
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

  function close() {
    if (request.current) return;
    dialog.current.close();
    onClose();
  }

  async function confirm() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const { order: saved } = await fetchJson(`/api/orders/${order.id}/cancel`, { method: "POST", signal: controller.signal });
      if (!controller.signal.aborted) onResult({ status: saved.status });
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401) return onSignIn();
      // It may have shipped since this page was opened.
      if (failure.code === "order_not_cancellable") {
        return onResult({ status: failure.details.currentStatus, problem: failure.message });
      }
      request.current = null;
      setPending(false);
      setError(failure.message);
    }
  }

  return (
    <dialog ref={dialog} className="removal-dialog" aria-labelledby="cancel-title" aria-describedby="cancel-impact"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}>
      <h2 id="cancel-title">Cancel order #{order.id}?</h2>
      <p id="cancel-impact">The whole order is cancelled and {total} is refunded to your card. This can’t be undone.</p>
      {error && <p role="alert">{error}</p>}
      <div className="removal-actions">
        <button type="button" className="outline-button" disabled={pending} onClick={close}>Keep order</button>
        <button type="button" className="remove-product" disabled={pending} onClick={confirm}>
          {pending ? "Cancelling…" : "Cancel order"}
        </button>
      </div>
    </dialog>
  );
}
