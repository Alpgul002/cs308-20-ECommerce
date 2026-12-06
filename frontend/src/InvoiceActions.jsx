import { useEffect, useId, useRef, useState } from "react";
import { downloadInvoice, loadInvoice } from "./invoice.js";

const invoiceDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function InvoiceDetails({ invoice }) {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: invoice.currency });
  const price = (cents) => Number.isSafeInteger(cents) ? money.format(cents / 100) : "Unavailable";

  return (
    <>
      <dl className="invoice-metadata">
        <div><dt>Invoice number</dt><dd>{invoice.number}</dd></div>
        <div><dt>Order number</dt><dd>#{invoice.orderId}</dd></div>
        <div><dt>Invoice date</dt><dd><time dateTime={invoice.issuedAt}>{invoiceDate.format(new Date(invoice.issuedAt))}</time></dd></div>
        <div><dt>Delivery address</dt><dd className="checkout-address">{invoice.deliveryAddress || "Address unavailable"}</dd></div>
      </dl>
      {invoice.items.length ? (
        <ul className="invoice-items" aria-label="Invoiced products">
          {invoice.items.map((item) => (
            <li key={item.productId}>
              <strong>{item.name}</strong>
              <dl className="invoice-metadata">
                <div><dt>Quantity</dt><dd>{item.quantity}</dd></div>
                <div><dt>Unit price</dt><dd>{price(item.unitPriceCents)}</dd></div>
                {Number.isSafeInteger(item.lineTotalCents) && (
                  <div><dt>Line total</dt><dd>{price(item.lineTotalCents)}</dd></div>
                )}
              </dl>
            </li>
          ))}
        </ul>
      ) : <p>No invoice items available.</p>}
      <div className="checkout-total"><span>Invoice total</span><strong>{price(invoice.totalCents)}</strong></div>
    </>
  );
}

function invoiceError(error, pdf) {
  switch (error.status) {
    case 401: return "Your session expired. Sign in again to access this invoice.";
    case 403: return "You do not have permission to access this invoice.";
    case 404: return "This invoice is unavailable.";
    case 409: return "The invoice PDF is unavailable because the order and payment totals do not match.";
    default: return pdf
      ? "Could not download a valid invoice PDF. Check your connection or try again."
      : "Could not load the invoice. Check your connection or try again.";
  }
}

export default function InvoiceActions({ orderId, onSignIn }) {
  const sectionId = useId();
  const viewRequest = useRef(null);
  const pdfRequest = useRef(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [pdf, setPdf] = useState(null);
  const expired = view?.status === 401 || pdf?.status === 401;

  useEffect(() => () => {
    viewRequest.current?.abort();
    pdfRequest.current?.abort();
  }, []);

  async function requestInvoice() {
    if (viewRequest.current || expired) return;
    const controller = new AbortController();
    viewRequest.current = controller;
    setView({ loading: true });
    try {
      const invoice = await loadInvoice(orderId, controller.signal);
      if (!controller.signal.aborted) setView({ invoice });
    } catch (error) {
      if (!controller.signal.aborted) setView({ status: error.status, error: invoiceError(error, false) });
    } finally {
      if (viewRequest.current === controller) viewRequest.current = null;
    }
  }

  function toggleInvoice() {
    if (open) {
      viewRequest.current?.abort();
      viewRequest.current = null;
      setView(null);
    } else {
      requestInvoice();
    }
    setOpen(!open);
  }

  async function requestPdf() {
    if (pdfRequest.current || expired) return;
    const controller = new AbortController();
    pdfRequest.current = controller;
    setPdf({ loading: true });
    try {
      await downloadInvoice(orderId, controller.signal);
      if (!controller.signal.aborted) setPdf({ started: true });
    } catch (error) {
      if (!controller.signal.aborted) setPdf({ status: error.status, error: invoiceError(error, true) });
    } finally {
      if (pdfRequest.current === controller) pdfRequest.current = null;
    }
  }

  return (
    <div className="invoice-access">
      <div className="invoice-actions">
        <button type="button" className="outline-button" onClick={toggleInvoice}
          aria-expanded={open} aria-controls={sectionId} disabled={expired}>
          {open ? "Hide invoice" : "View invoice"}
        </button>
        <button type="button" className="outline-button" disabled={pdf?.loading || expired} onClick={requestPdf}>
          {pdf?.loading ? "Preparing PDF…" : "Download PDF invoice"}
        </button>
      </div>
      {expired && (
        <div>
          <p className="checkout-error" role="alert">{invoiceError({ status: 401 })}</p>
          <button type="button" className="outline-button" onClick={onSignIn}>Sign in again</button>
        </div>
      )}
      {!expired && pdf?.loading && <p role="status">Preparing your invoice PDF…</p>}
      {!expired && pdf?.started && <p role="status">Invoice PDF download started.</p>}
      {!expired && pdf?.error && <p className="checkout-error" role="alert">{pdf.error}</p>}
      <section id={sectionId} hidden={!open || expired} aria-label={`Invoice for order #${orderId}`}>
        {view?.loading && <p role="status">Loading invoice…</p>}
        {view?.error && (
          <>
            <p className="checkout-error" role="alert">{view.error}</p>
            {![401, 403, 404].includes(view.status) &&
              <button type="button" className="outline-button" onClick={requestInvoice}>Try again</button>}
          </>
        )}
        {view?.invoice === null && <p role="status">This invoice is unavailable.</p>}
        {!expired && view?.invoice && <InvoiceDetails invoice={view.invoice} />}
      </section>
    </div>
  );
}
