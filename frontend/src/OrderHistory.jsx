import { useEffect, useRef, useState } from "react";
import { deliveryStatusLabel, loadOrderHistory } from "./orderHistory.js";

import CancelOrderDialog from "./CancelOrderDialog.jsx";
import ReturnRequest from "./ReturnRequest.jsx";
import InvoiceActions from "./InvoiceActions.jsx";

const orderDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function OrderCard({ order, onSignIn, onChange, onRefresh, onAccessError }) {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: order.currency });
  const total = money.format(order.totalCents / 100);
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState("");
  const heading = useRef(null);
  const cancelButton = useRef(null);

  function finishCancelling({ status, problem = "" }) {
    setCancelling(false);
    setProblem(problem);
    onChange(order.id, status);
    heading.current.focus();
  }

  return (
    <article className="order-history-card" aria-labelledby={`order-${order.id}`}>
      <header className="order-history-header">
        <div>
          <h3 id={`order-${order.id}`} ref={heading} tabIndex={-1}>Order #{order.id}</h3>
          <time dateTime={order.createdAt}>{orderDate.format(new Date(order.createdAt))}</time>
        </div>
        <p className="order-delivery-status">Delivery status <strong>{deliveryStatusLabel(order.status)}</strong></p>
      </header>
      {order.items.length > 0 && (
        <ul className="order-history-items" aria-label="Purchased products">
          {order.items.map((item) => (
            <li className="checkout-item" key={item.productId}>
              <div><strong>{item.name}</strong><span>Quantity {item.quantity}</span></div>
              <b>{money.format(item.lineTotalCents / 100)}</b>
            </li>
          ))}
        </ul>
      )}
      <dl className="order-history-details">
        <div>
          <dt>Delivery address</dt>
          <dd className="checkout-address">{order.deliveryAddress || "Address unavailable"}</dd>
        </div>
        <div>
          <dt>Order total</dt>
          <dd><strong>{total}</strong></dd>
        </div>
      </dl>
      {problem && <p className="order-cancel-problem" role="alert">{problem}</p>}
      {order.refunded && <p className="order-refunded" role="status">{total} was refunded to your card.</p>}
      {order.hasInvoice && <InvoiceActions orderId={order.id} onSignIn={onSignIn} />}
      {order.status === "delivered" && order.hasInvoice && !order.refunded && (
        <ReturnRequest order={order} money={money} onRefresh={onRefresh} onAccessError={onAccessError} />
      )}
      {order.status === "processing" && (
        <button type="button" className="remove-product order-cancel" ref={cancelButton}
          onClick={() => { setProblem(""); setCancelling(true); }}>Cancel order</button>
      )}
      {order.status === "in-transit" && !problem && (
        <p className="order-shipped">This order has shipped, so it can no longer be cancelled.</p>
      )}
      {cancelling && <CancelOrderDialog order={order} total={total} onSignIn={onSignIn} onResult={finishCancelling}
        onClose={() => { setCancelling(false); cancelButton.current?.focus(); }} />}
    </article>
  );
}

export default function OrderHistory({ onSignIn, focusOrders, onCatalogChange }) {
  const [history, setHistory] = useState({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const heading = useRef(null);

  function reload() {
    setHistory({ state: "loading" });
    setRetry((count) => count + 1);
  }

  function changeStatus(id, status) {
    const cancelled = status === "cancelled";
    setHistory((current) => ({
      ...current,
      orders: current.orders.map((order) => order.id !== id ? order
        : { ...order, status, ...(cancelled && { hasInvoice: false, refunded: true }) })
    }));
    if (cancelled) onCatalogChange?.();
  }

  useEffect(() => { if (focusOrders) heading.current.focus(); }, [focusOrders]);

  useEffect(() => {
    const controller = new AbortController();
    loadOrderHistory(controller.signal)
      .then((orders) => {
        if (!controller.signal.aborted) setHistory({ state: "loaded", orders });
      })
      .catch(({ status }) => {
        if (!controller.signal.aborted) {
          setHistory({ state: "error", status });
        }
      });
    return () => controller.abort();
  }, [retry]);

  return (
    <section className="order-history" aria-labelledby="my-orders">
      <h2 id="my-orders" ref={heading} tabIndex={-1}>My orders</h2>
      {history.state === "loading" && <p role="status">Loading your orders…</p>}
      {history.state === "error" && (
        <div className="order-history-error">
          {history.status === 401 ? (
            <>
              <p role="alert">Your session expired. Sign in again to view your orders.</p>
              <button type="button" className="outline-button" onClick={onSignIn}>Sign in again</button>
            </>
          ) : history.status === 403 ? (
            <p role="alert">Order history is available to customer accounts.</p>
          ) : (
            <>
              <p role="alert">We couldn’t load your orders. Please try again.</p>
              <button type="button" className="outline-button" onClick={reload}>Try again</button>
            </>
          )}
        </div>
      )}
      {history.state === "loaded" && (history.orders.length === 0 ? (
        <p role="status">You haven’t placed any orders yet.</p>
      ) : (
        history.orders.map((order) => <OrderCard key={order.id} order={order} onSignIn={onSignIn} onChange={changeStatus}
          onRefresh={reload} onAccessError={(status) => setHistory({ state: "error", status })} />)
      ))}
    </section>
  );
}
