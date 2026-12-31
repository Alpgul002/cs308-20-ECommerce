import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import InvoiceActions from "./InvoiceActions.jsx";
import { formatPrice } from "./cart.js";
import { fetchJson } from "./api.js";
import { deliveryStatusLabel } from "./orderHistory.js";
import { useRemote } from "./storefront.js";

const transitions = { processing: "in-transit", "in-transit": "delivered" };

// Delivery rows contain purchase names and quantities, but only the order
// snapshot has unit prices. Request those only when the manager expands a card.
function DeliveryItems({ delivery, onAccessError }) {
  const [open, setOpen] = useState(false);
  const [prices, setPrices] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || prices || failed) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchJson(`/api/orders/${delivery.orderId}`, { signal })
      .then(({ order }) => {
        if (signal.aborted) return;
        if (order.id !== delivery.orderId) throw new Error("Unexpected order");
        setPrices(new Map(order.items.map(({ productId, unitPriceCents, lineTotalCents }) =>
          [productId, { unitPriceCents, lineTotalCents }])));
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (error.status === 401 || error.status === 403) onAccessError(error.status);
        else setFailed(true);
      });
    return () => controller.abort();
  }, [open, prices, failed, delivery.orderId, onAccessError]);

  return (
    <>
      <ul className="order-history-items delivery-items" aria-label="Purchased products">
        {delivery.items.map(({ productId, name, quantity }) => (
          <li className="checkout-item" key={productId}>
            <div><strong>{name}</strong><span>Product ID {productId}</span></div>
            <strong>Quantity {quantity}</strong>
          </li>
        ))}
      </ul>
      <details className="delivery-prices" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>Purchase prices</summary>
        {failed ? (
          <div>
            <p role="alert">Could not load purchase prices.</p>
            <button type="button" className="outline-button" onClick={() => {
              setFailed(false);
            }}>Retry prices</button>
          </div>
        ) : prices ? (
          <dl>
            {delivery.items.map(({ productId, name }) => {
              const price = prices.get(productId);
              return (
                <div key={productId}>
                  <dt>{name} ({productId})</dt>
                  <dd>{Number.isInteger(price?.unitPriceCents) && Number.isInteger(price?.lineTotalCents)
                    ? <>{formatPrice(price.unitPriceCents)} each · Line total <strong>{formatPrice(price.lineTotalCents)}</strong></>
                    : "Price unavailable"}</dd>
                </div>
              );
            })}
          </dl>
        ) : open && <p role="status">Loading purchase prices…</p>}
      </details>
    </>
  );
}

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
        setCurrent((previous) => ({ ...previous, status: currentStatus, completed: currentStatus === "delivered", nextStatus: allowedNext }));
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
    <article className="order-history-card" data-completed={current.completed} aria-labelledby={titleId}>
      <header className="order-history-header">
        <h2 id={titleId} ref={heading} tabIndex={-1}>Order #{current.orderId}</h2>
        <p className="order-delivery-status">Delivery status <strong>{deliveryStatusLabel(current.status)}</strong></p>
      </header>
      <dl className="delivery-facts">
        <div><dt>Delivery ID</dt><dd>{current.deliveryId}</dd></div>
        <div><dt>Customer ID</dt><dd>{current.customer.id}</dd></div>
        <div><dt>Completed</dt><dd>{current.completed ? "Yes" : "No"}</dd></div>
        <div><dt>Total price</dt><dd>{formatPrice(current.totalCents)}</dd></div>
      </dl>
      <DeliveryItems delivery={current} onAccessError={onAccessError} />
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
      {/* The list contains paid deliveries. A concurrent cancellation can invalidate a visible row. */}
      {current.status !== "cancelled" && (
        <InvoiceActions key={current.orderId} orderId={current.orderId} onAccessError={onAccessError} />
      )}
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
