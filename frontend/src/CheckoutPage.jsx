import {
  ArrowLeft,
  CheckCircle2,
  PackageCheck,
  ShoppingBag
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { sendJson } from "./api.js";
import InvoiceDetailsFields from "./InvoiceDetailsFields.jsx";
import ProductArt from "./ProductArt.jsx";
import { formatPrice } from "./cart.js";
import SavedAddresses, { useSavedAddresses } from "./SavedAddresses.jsx";
import { EMPTY_INVOICE, validateInvoiceDraft } from "./invoiceDetails.js";

export default function CheckoutPage({
  user,
  cart,
  productsById,
  cartNotice,
  initialAddressId,
  initialInvoice = EMPTY_INVOICE,
  onQuote,
  onBack,
  onContinue,
  onSignIn
}) {
  const [selectedId, setSelectedId] = useState(initialAddressId);
  const [changingAddress, setChangingAddress] = useState(false);
  const book = useSavedAddresses();
  const selected = book.addresses.find((address) => address.id === selectedId) ?? book.addresses[0];
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState("");
  const [invoice, setInvoice] = useState(initialInvoice);
  const [invoiceErrors, setInvoiceErrors] = useState({});
  const invoiceInputs = {
    invoiceName: useRef(null), invoiceTaxId: useRef(null), invoiceTaxOffice: useRef(null), billingAddress: useRef(null)
  };
  const [retry, setRetry] = useState(0);
  const backButton = useRef(null);

  useEffect(() => {
    backButton.current.focus();
  }, []);

  useEffect(() => {
    let active = true;

    if (!cart.length) return;
    sendJson("/api/cart/validate", "POST", { items: cart })
      .then((data) => {
        if (!active) return;
        setQuote(data);
        onQuote?.(data);
        setError("");
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      });

    return () => {
      active = false;
    };
  }, [cart, retry, onQuote]);

  function continueToPayment() {
    if (!cart.length || !quote?.valid || error || !selected || changingAddress) return;

    const errors = validateInvoiceDraft(invoice, user.name);
    setInvoiceErrors(errors);
    const firstError = Object.keys(errors)[0];
    if (firstError) {
      invoiceInputs[firstError].current?.focus();
      return;
    }

    onContinue({
      deliveryAddressId: selected.id,
      deliveryAddress: selected.deliveryAddress,
      deliveryAddressTitle: selected.title,
      invoice,
      totalCents: quote.subtotalCents
    });
  }

  return (
    <main className="checkout-page">
      <div className="page-container checkout-shell">
        <button
          type="button"
          className="login-back"
          ref={backButton}
          onClick={() => onBack(selected?.id, invoice)}
        >
          <ArrowLeft size={18} />
          Back to bag
        </button>

        <div className="checkout-heading">
          <div>
            <p className="eyebrow">SECURE CHECKOUT</p>
            <h1>Review your delivery</h1>
            <p>
              Confirm your products and delivery address before payment.
            </p>
          </div>

          <ol className="checkout-step" aria-label="Checkout progress">
            <li aria-current="step">Delivery</li>
            <li>Payment</li>
          </ol>
        </div>

        {cartNotice}

        {!cart.length && (
          <p className="checkout-state" role="status">Your bag is empty. Add a product before checking out.</p>
        )}

        {cart.length > 0 && !quote && !error && (
          <div className="checkout-state" role="status">
            Checking current prices and stock…
          </div>
        )}

        {error && (
          <div
            className="checkout-state checkout-state--error"
            role="alert"
          >
            <p>{error}</p>
            <button type="button" className="outline-button" onClick={() => {
              setError("");
              setRetry((current) => current + 1);
            }}>Try again</button>
          </div>
        )}

        {cart.length > 0 && !error && quote && (
          <div className="checkout-grid">
            <section
              className="checkout-card"
              aria-label="Delivery address"
            >
              <SavedAddresses book={book} userName={user.name} selectedId={selected?.id}
                onSelect={setSelectedId} onChanging={setChangingAddress} onSignIn={onSignIn} />

              <h3 className="invoice-details-title">Invoice details</h3>
              <InvoiceDetailsFields
                value={invoice}
                accountName={user.name}
                errors={invoiceErrors}
                fieldRefs={invoiceInputs}
                onChange={(next) => {
                  setInvoice(next);
                  setInvoiceErrors({});
                }}
              />

              <p className="checkout-help">
                <CheckCircle2 size={15} />
                Signed in as {user.name}
              </p>
            </section>

            <aside
              className="checkout-card order-summary"
              aria-labelledby="summary-title"
            >
              <div className="checkout-card-title">
                <ShoppingBag size={20} />

                <div>
                  <p className="eyebrow">YOUR BAG</p>
                  <h2 id="summary-title">Order summary</h2>
                </div>
              </div>

              <div className="checkout-items">
                {quote.items.map((line) => {
                  const product = productsById[line.productId];

                  return (
                    <div
                      className="checkout-item"
                      key={line.productId}
                    >
                      {product && (
                        <ProductArt
                          product={product}
                          variant="mini"
                        />
                      )}

                      <div>
                        <strong>
                          {line.name ||
                            product?.name ||
                            line.productId}
                        </strong>

                        <span>Quantity {line.quantity}</span>

                        {!line.available && (
                          <small>{line.reason}</small>
                        )}
                      </div>

                      <b>
                        {line.unitPriceCents === null ? "—" : formatPrice(line.lineTotalCents)}
                      </b>
                    </div>
                  );
                })}
              </div>

              <div className="checkout-total">
                <span>Total</span>
                <strong>
                  {formatPrice(quote.subtotalCents)}
                </strong>
              </div>

              {!quote.valid && (
                <p
                  className="checkout-error"
                  role="alert"
                >
                  Update your bag before continuing. One or more
                  products are unavailable.
                </p>
              )}

              <button
                className="primary-button wide"
                type="button"
                onClick={continueToPayment}
                disabled={!quote.valid || !selected || changingAddress}
              >
                Continue to payment
                <PackageCheck size={18} />
              </button>
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
