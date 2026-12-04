import { MapPin, PackageCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import { useRemote } from "./storefront.js";

export default function OrderConfirmationPage({ order, onDone }) {
  const heading = useRef(null);
  useEffect(() => { heading.current.focus(); }, []);
  const invoicePath = `/api/orders/${order.id}/invoice`;
  const { data, error } = useRemote(invoicePath);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: order.currency });
  const status = { processing: "Processing", "in-transit": "In transit", delivered: "Delivered" };

  return (
    <main className="checkout-page">
      <div className="page-container checkout-shell">
        <div className="checkout-heading">
          <div>
            <p className="eyebrow">TEST ORDER #{order.id}</p>
            <h1 ref={heading} tabIndex={-1}>Order confirmed</h1>
            <p>Your mock payment succeeded and your order was placed.</p>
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
            {data && <p>Invoice <strong>{data.invoice.number}</strong></p>}
            {error && <p role="alert">Could not load the invoice number. You can reopen the invoice in My orders.</p>}
            <a href={`${invoicePath}.pdf`} download>Download PDF invoice</a>
            <div className="checkout-total">
              <span>Total paid</span><strong>{money.format(order.totalCents / 100)}</strong>
            </div>
          </section>
          <section className="checkout-card" aria-labelledby="confirmed-delivery">
            <div className="checkout-card-title">
              <MapPin size={20} aria-hidden="true" />
              <h2 id="confirmed-delivery">Delivery details</h2>
            </div>
            <p><strong>{status[order.status] ?? order.status}</strong></p>
            <p className="checkout-address">{order.deliveryAddress}</p>
            <button type="button" className="primary-button wide" onClick={onDone}>Continue shopping</button>
          </section>
        </div>
      </div>
    </main>
  );
}
