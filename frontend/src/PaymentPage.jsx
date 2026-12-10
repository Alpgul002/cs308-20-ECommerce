import { ArrowLeft, CreditCard, MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatPrice } from "./cart.js";
import { placeMockOrder, TEST_CARDS, validateTestPayment } from "./payment.js";

import { beginAttempt, finishAttempt } from "./checkoutAttempt.js";

export default function PaymentPage({ userId, draft, onBack, onCancel, onSignIn, onSuccess }) {
  const [processing, setProcessing] = useState(false);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const inFlight = useRef(false);
  const heading = useRef(null);

  useEffect(() => { heading.current.focus(); }, []);

  const uncertain = failure && (!failure.status || (failure.status >= 500));
  const needsReview = failure?.status === 409 || failure?.status === 403 || failure?.status === 401;

  useEffect(() => {
    if (!processing && !uncertain) return;
    function warnBeforeLeaving(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [processing, uncertain]);

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || needsReview) return;

    const fields = event.currentTarget.elements;
    const payment = {
      cardNumber: fields.cardNumber.value,
      cardHolder: fields.cardHolder.value.trim(),
      expiryMonth: Number(fields.expiryMonth.value),
      expiryYear: Number(fields.expiryYear.value),
      cvc: fields.cvc.value
    };
    fields.cardNumber.value = "";
    fields.cvc.value = "";

    const validation = validateTestPayment(payment);
    setErrors(validation);
    const firstError = Object.keys(validation)[0];
    if (firstError) {
      fields[firstError === "expiry" ? "expiryMonth" : firstError].focus();
      return;
    }

    inFlight.current = true;
    setProcessing(true);
    setFailure(null);
    let order;
    const key = beginAttempt(userId);
    try {
      const request = placeMockOrder(draft, payment, key);
      payment.cardNumber = "";
      payment.cvc = "";
      order = await request;
      finishAttempt(userId, key);
    } catch (error) {
      const { status } = error;
      if ([400, 402, 403, 409].includes(status)) finishAttempt(userId, key);
      setFailure({
        status,
        items: error.items,
        totalCents: error.totalCents,
        message: status >= 400 && status < 500
          ? error.message
          : "We could not confirm the payment. Enter a test card number and retry here to check the same attempt."
      });
    } finally {
      inFlight.current = false;
      setProcessing(false);
    }
    if (order) onSuccess(order);
  }

  return (
    <main className="checkout-page">
      <div className="page-container checkout-shell">
        <button type="button" className="login-back" disabled={processing || uncertain} onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" /> Back to delivery
        </button>
        <div className="checkout-heading">
          <div>
            <p className="eyebrow">TEST CHECKOUT</p>
            <h1 ref={heading} tabIndex={-1}>Mock payment</h1>
            <p>Use the test details below. No real money will be charged.</p>
          </div>
          <ol className="checkout-step" aria-label="Checkout progress">
            <li>Delivery</li>
            <li aria-current="step">Payment</li>
          </ol>
        </div>

        <form className="checkout-grid" method="post" autoComplete="off" noValidate onSubmit={submit}>
          <section className="checkout-card" aria-labelledby="payment-title">
            <div className="checkout-card-title">
              <CreditCard size={20} aria-hidden="true" />
              <h2 id="payment-title">Test card details</h2>
            </div>
            <fieldset className="payment-fields" disabled={processing || needsReview}>
              <legend className="sr-only">Test card details</legend>
              <label className="checkout-field">
                Test card number
                <input name="cardNumber" type="text" inputMode="numeric" placeholder="Enter a test card number" required
                  aria-invalid={Boolean(errors.cardNumber)}
                  aria-describedby={errors.cardNumber ? "card-error test-card-help" : "test-card-help"} />
              </label>
              {errors.cardNumber && <p className="checkout-error" id="card-error">{errors.cardNumber}</p>}
              <details id="test-card-help" className="checkout-help">
                <summary>View test card numbers</summary>
                <ul>
                  {Object.entries(TEST_CARDS).map(([number, result]) => (
                    <li key={number}>{result} · {number.match(/.{4}/g).join(" ")}</li>
                  ))}
                </ul>
              </details>

              <label className="checkout-field">
                Test cardholder name
                <input name="cardHolder" placeholder="Test Customer" maxLength={100} required
                  aria-invalid={Boolean(errors.cardHolder)} aria-describedby={errors.cardHolder ? "holder-error" : undefined} />
              </label>
              {errors.cardHolder && <p className="checkout-error" id="holder-error">{errors.cardHolder}</p>}

              <div className="payment-expiry">
                <label className="checkout-field">
                  Expiry month
                  <input name="expiryMonth" inputMode="numeric" placeholder="MM" maxLength={2} required
                    aria-invalid={Boolean(errors.expiry)} aria-describedby={errors.expiry ? "expiry-error" : undefined} />
                </label>
                <label className="checkout-field">
                  Expiry year
                  <input name="expiryYear" inputMode="numeric" placeholder="YYYY" maxLength={4} required
                    aria-invalid={Boolean(errors.expiry)} aria-describedby={errors.expiry ? "expiry-error" : undefined} />
                </label>
              </div>
              {errors.expiry && <p className="checkout-error" id="expiry-error">{errors.expiry}</p>}

              <label className="checkout-field">
                Test security code (use 123)
                <input name="cvc" type="password" inputMode="numeric" maxLength={3} required
                  aria-invalid={Boolean(errors.cvc)} aria-describedby={errors.cvc ? "cvc-error" : undefined} />
              </label>
              {errors.cvc && <p className="checkout-error" id="cvc-error">{errors.cvc}</p>}
            </fieldset>
          </section>

          <aside className="checkout-card" aria-labelledby="payment-summary">
            <div className="checkout-card-title">
              <MapPin size={20} aria-hidden="true" />
              <h2 id="payment-summary">Deliver to</h2>
            </div>
            {draft.deliveryAddressTitle && <strong>{draft.deliveryAddressTitle}</strong>}
            <p className="checkout-address">{draft.deliveryAddress}</p>
            {draft.invoice && (
              <p className="payment-invoice-summary">
                {draft.invoice.type === "corporate"
                  ? `Corporate invoice: ${draft.invoice.name.trim()}`
                  : `Individual invoice: ${draft.invoice.name.trim() || "account name"}`}
              </p>
            )}
            <div className="checkout-total">
              <span>Total</span><strong>{formatPrice(draft.totalCents)}</strong>
            </div>
            {failure && <div className="checkout-error" role="alert">
              {failure.message}
              {Number.isSafeInteger(failure.totalCents) && <p>Updated total: {formatPrice(failure.totalCents)}</p>}
              {failure.items?.map((line) => <p key={line.productId}>
                {line.name}: requested {line.requested}, available {line.available}
              </p>)}
            </div>}
            {processing && <p className="checkout-help" role="status">Processing test payment…</p>}
            {failure?.status === 401 ? (
              <button type="button" className="primary-button wide" onClick={onSignIn}>Sign in again</button>
            ) : (
              <button type="submit" className="primary-button wide" disabled={processing || needsReview}>
                {processing ? "Processing…" : failure && !needsReview ? "Retry mock payment" : "Place test order"}
              </button>
            )}
            <button type="button" className="outline-button wide payment-cancel" disabled={processing || uncertain} onClick={onCancel}>
              Cancel to bag
            </button>
          </aside>
        </form>
      </div>
    </main>
  );
}
