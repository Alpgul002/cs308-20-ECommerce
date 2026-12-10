import { useEffect, useRef, useState } from "react";
import { deliveryStatusLabel, loadOrderHistory } from "./orderHistory.js";

import InvoiceActions from "./InvoiceActions.jsx";

const orderDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function OrderCard({ order, onSignIn }) {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: order.currency });

  return (
    <article className="order-history-card" aria-labelledby={`order-${order.id}`}>
      <header className="order-history-header">
        <div>
          <h3 id={`order-${order.id}`}>Order #{order.id}</h3>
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
          <dd><strong>{money.format(order.totalCents / 100)}</strong></dd>
        </div>
      </dl>
      {order.hasInvoice && <InvoiceActions orderId={order.id} onSignIn={onSignIn} />}
    </article>
  );
}

export default function OrderHistory({ onSignIn, focusOrders }) {
  const [history, setHistory] = useState({ state: "loading" });
  const [retry, setRetry] = useState(0);
  const heading = useRef(null);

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
              <button type="button" className="outline-button" onClick={() => {
                setHistory({ state: "loading" });
                setRetry((count) => count + 1);
              }}>Try again</button>
            </>
          )}
        </div>
      )}
      {history.state === "loaded" && (history.orders.length === 0 ? (
        <p role="status">You haven’t placed any orders yet.</p>
      ) : (
        history.orders.map((order) => <OrderCard key={order.id} order={order} onSignIn={onSignIn} />)
      ))}
    </section>
  );
}
