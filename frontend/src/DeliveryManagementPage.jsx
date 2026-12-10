import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import { deliveryStatusLabel } from "./orderHistory.js";
import { useRemote } from "./storefront.js";

const transitions = { processing: "in-transit", "in-transit": "delivered" };

function DeliveryCard({ delivery, onAccessError }) {
  const [current, setCurrent] = useState(delivery);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const request = useRef(null);
  const heading = useRef(null);
  const next = transitions[current.status] === current.nextStatus ? current.nextStatus : null;

  useEffect(() => () => request.current?.abort(), []);

  async function advance() {
    if (!next || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const { delivery: updated } = await fetchJson(`/api/deliveries/${current.deliveryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      setCurrent(updated);
      setNotice(`Order #${updated.orderId} is now ${deliveryStatusLabel(updated.status)}.`);
      if (!updated.nextStatus) heading.current.focus();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401 || failure.status === 403) {
        onAccessError(failure.status);
      } else if (failure.status === 409 && failure.code === "invalid_transition") {
        const { currentStatus, allowedNext } = failure.details;
        setCurrent((previous) => ({ ...previous, status: currentStatus, nextStatus: allowedNext }));
        setError(`This delivery changed since you opened it. Current status: ${deliveryStatusLabel(currentStatus)}.`);
        if (!allowedNext) heading.current.focus();
      } else if (failure.status === 409) {
        setCurrent((previous) => ({ ...previous, nextStatus: null }));
        setError("This delivery may have changed. Reopen Manage deliveries before trying again.");
        heading.current.focus();
      } else {
        setError("Could not update this delivery. Please try again.");
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }

  const titleId = `delivery-order-${current.orderId}`;
  return (
    <article className="order-history-card" aria-labelledby={titleId}>
      <header className="order-history-header">
        <h2 id={titleId} ref={heading} tabIndex={-1}>Order #{current.orderId}</h2>
        <p className="order-delivery-status">Delivery status <strong>{deliveryStatusLabel(current.status)}</strong></p>
      </header>
      <ul className="order-history-items delivery-items" aria-label="Purchased products">
        {current.items.map(({ productId, name, quantity }) => (
          <li className="checkout-item" key={productId}>
            <div><strong>{name}</strong><span>Quantity {quantity}</span></div>
          </li>
        ))}
      </ul>
      <dl className="order-history-details">
        <div>
          <dt>Delivery address</dt>
          <dd className="checkout-address">{current.deliveryAddress || "Address unavailable"}</dd>
        </div>
      </dl>
      <div className="delivery-actions">
        {next && (
          <button type="button" className="primary-button" onClick={advance} disabled={pending}
            aria-label={pending ? `Updating order #${current.orderId}` : `Mark order #${current.orderId} as ${deliveryStatusLabel(next)}`}>
            {pending ? "Updating delivery…" : `Mark as ${deliveryStatusLabel(next)}`}
          </button>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <p className="order-history-error" role="alert">{error}</p>}
      </div>
    </article>
  );
}

export default function DeliveryManagementPage({ onBack, onSignIn }) {
  const heading = useRef(null);
  const [retry, setRetry] = useState(0);
  const [accessError, setAccessError] = useState(null);
  const { data, loading, error } = useRemote(accessError ? null : "/api/deliveries", retry);
  const status = accessError ?? error?.status;
  const denied = status === 401 || status === 403;

  useEffect(() => { heading.current.focus(); }, []);

  return (
    <main className="checkout-page delivery-page">
      <div className="page-container checkout-shell">
        <button type="button" className="login-back" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" /> Back to store
        </button>
        <div className="checkout-heading">
          <div>
            <p className="eyebrow">PRODUCT MANAGER</p>
            <h1 ref={heading} tabIndex={-1}>Manage deliveries</h1>
            <p>Review paid orders and update their delivery status.</p>
          </div>
        </div>
        <div className="delivery-list">
          {denied && (
            <div className="checkout-state">
              <p role="alert">{status === 401
                ? "Your session expired. Sign in again to manage deliveries."
                : "Only product managers can manage deliveries."}</p>
              {status === 401 && <button className="primary-button" type="button" onClick={onSignIn}>Sign in again</button>}
            </div>
          )}
          {!denied && loading && <p className="checkout-state" role="status">Loading deliveries…</p>}
          {!denied && error && (
            <div className="checkout-state">
              <p role="alert">Could not load deliveries. Please try again.</p>
              <button className="outline-button" type="button" onClick={() => setRetry((value) => value + 1)}>Try again</button>
            </div>
          )}
          {!denied && data?.deliveries.length === 0 && (
            <p className="checkout-state" role="status">No paid deliveries yet.</p>
          )}
          {!denied && data?.deliveries.map((delivery) => (
            <DeliveryCard key={delivery.deliveryId} delivery={delivery} onAccessError={setAccessError} />
          ))}
        </div>
      </div>
    </main>
  );
}
