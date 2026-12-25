import { MapPin, PackageCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import InvoiceActions from "./InvoiceActions.jsx";
import { deliveryStatusLabel } from "./orderHistory.js";

export function confirmationDetails({ id, currency, status, deliveryAddress, totalCents, items }) {
  return {
    id, currency, status, deliveryAddress, totalCents,
    items: items.map(({ productId, name, quantity, lineTotalCents }) => ({ productId, name, quantity, lineTotalCents }))
  };
}

export default function OrderConfirmationPage({ order, onDone, onMyOrders, onSignIn }) {
  const heading = useRef(null);
  useEffect(() => { heading.current.focus(); }, []);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: order.currency });
  const cancelled = order.status === "cancelled";

  return (
    <main className="checkout-page">
      <div className="page-container checkout-shell">
        <div className="checkout-heading">
          <div>
            <p className="eyebrow">ORDER #{order.id}</p>
            <h1 ref={heading} tabIndex={-1}>{cancelled ? "Order cancelled" : "Order confirmed"}</h1>
            {!cancelled && <p>Your payment succeeded and your order was placed.</p>}
          </div>
        </div>
        <div className="checkout-grid">
          <section className="checkout-card" aria-labelledby="confirmed-products">
            <div className="checkout-card-title">
              <PackageCheck size={20} aria-hidden="true" />
              <h2 id="confirmed-products">Purchased products</h2>
            </div>
            {order.items.map((item) => (
              <div className="checkout-item" key={item.productId}>
                <div><strong>{item.name}</strong><span>Quantity {item.quantity}</span></div>
                <b>{money.format(item.lineTotalCents / 100)}</b>
              </div>
            ))}
            <div className="checkout-total">
              <span>Total paid</span><strong>{money.format(order.totalCents / 100)}</strong>
            </div>
            <InvoiceActions orderId={order.id} onSignIn={onSignIn} />
          </section>
          <section className="checkout-card" aria-labelledby="confirmed-delivery">
            <div className="checkout-card-title">
              <MapPin size={20} aria-hidden="true" />
              <h2 id="confirmed-delivery">Delivery details</h2>
            </div>
            <p><strong>{deliveryStatusLabel(order.status)}</strong></p>
            <p className="checkout-address">{order.deliveryAddress}</p>
            <button type="button" className="primary-button wide" onClick={onDone}>Continue shopping</button>
            <button type="button" className="outline-button wide payment-cancel" onClick={onMyOrders}>My orders</button>
          </section>
        </div>
      </div>
    </main>
  );
}
