import { useEffect, useId, useRef, useState } from "react";
import { downloadInvoice, loadInvoice } from "./invoice.js";

const invoiceDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const typeLabel = { individual: "Individual invoice", corporate: "Corporate invoice" };

function Party({ title, lines }) {
  return (
    <div className="formal-invoice-party">
      <h4>{title}</h4>
      <strong>{lines[0]}</strong>
      {lines.slice(1).filter(Boolean).map((line) => <span key={line}>{line}</span>)}
    </div>
  );
}

// SCRUM-45: the same layout as the PDF invoice, built from the invoice JSON.
function InvoiceDetails({ invoice }) {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: invoice.currency });
  const price = (cents) => Number.isSafeInteger(cents) ? money.format(cents / 100) : "Unavailable";
  const { seller, buyer, vat } = invoice;
  const corporate = buyer?.type === "corporate";
  const shipTo = !buyer || invoice.deliveryAddress !== buyer.address;

  return (
    <article className="formal-invoice">
      <header className="formal-invoice-head">
        <div>
          <h3>Invoice</h3>
          {buyer && <p className="eyebrow">{typeLabel[buyer.type] ?? typeLabel.individual}</p>}
        </div>
        <span className="brand formal-invoice-brand" aria-label="Orbit Store">
          <span className="brand-symbol" aria-hidden="true"><span /><span /><span /><span /></span>
          <span aria-hidden="true">orbit<span className="brand-period">.</span></span>
        </span>
      </header>
      <dl className="invoice-metadata">
        <div><dt>Invoice number</dt><dd>{invoice.number}</dd></div>
        <div><dt>Date of issue</dt><dd><time dateTime={invoice.issuedAt}>{invoiceDate.format(new Date(invoice.issuedAt))}</time></dd></div>
        <div><dt>Order number</dt><dd>#{invoice.orderId}</dd></div>
      </dl>
      <div className="formal-invoice-parties">
        {seller && <Party title="From" lines={[seller.name, seller.address, `Tax office: ${seller.taxOffice}`, `VKN: ${seller.taxId}`]} />}
        {buyer && (
          <Party title="Bill to" lines={[
            buyer.name, buyer.address,
            corporate && `Tax office: ${buyer.taxOffice}`,
            buyer.taxId && `${corporate ? "VKN" : "TCKN"}: ${buyer.taxId}`
          ]} />
        )}
        {shipTo && (
          <div className="formal-invoice-party">
            <h4>{buyer ? "Ship to" : "Delivery address"}</h4>
            <span className="checkout-address">{invoice.deliveryAddress || "Address unavailable"}</span>
          </div>
        )}
      </div>
      {invoice.items.length ? (
        <div className="formal-invoice-table">
          <table aria-label="Invoiced products">
            <thead>
              <tr><th scope="col">Description</th><th scope="col">Quantity</th><th scope="col">Unit price</th>
                {vat && <th scope="col">VAT</th>}<th scope="col">Amount</th></tr>
            </thead>
            <tbody>
              {invoice.items.map((item) => (
                <tr key={item.productId}>
                  <th scope="row">{item.name}</th>
                  <td>{item.quantity}</td>
                  <td>{price(item.unitPriceCents)}</td>
                  {vat && <td>{vat.ratePercent}%</td>}
                  <td>{Number.isSafeInteger(item.lineTotalCents) ? price(item.lineTotalCents) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No invoice items available.</p>}
      <dl className="formal-invoice-totals">
        {vat && <>
          <div><dt>Total excluding VAT</dt><dd>{price(vat.netCents)}</dd></div>
          <div><dt>VAT ({vat.ratePercent}% on {price(vat.netCents)})</dt><dd>{price(vat.vatCents)}</dd></div>
        </>}
        <div className="formal-invoice-grand"><dt>Total</dt><dd>{price(invoice.totalCents)}</dd></div>
      </dl>
      {vat && <p className="formal-invoice-note">Prices include {vat.ratePercent}% VAT.</p>}
    </article>
  );
}

export function invoiceError(error, pdf) {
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

export default function InvoiceActions({ orderId, onSignIn, onAccessError, selectedInvoice }) {
  const sectionId = useId();
  const viewRequest = useRef(null);
  const pdfRequest = useRef(null);
  const [open, setOpen] = useState(Boolean(selectedInvoice));
  const [view, setView] = useState(null);
  const [pdf, setPdf] = useState(null);
  const expired = view?.status === 401 || pdf?.status === 401;

  useEffect(() => () => {
    viewRequest.current?.abort();
    pdfRequest.current?.abort();
  }, []);

  function reportFailure(error, pdfDownload) {
    if (onAccessError && (error.status === 401 || error.status === 403)) {
      // Staff access was lost. Unmount every restricted card, including open invoices.
      onAccessError(error.status);
      return;
    }
    const update = pdfDownload ? setPdf : setView;
    update({ status: error.status, error: invoiceError(error, pdfDownload) });
  }

  async function requestInvoice() {
    if (viewRequest.current || expired) return;
    const controller = new AbortController();
    viewRequest.current = controller;
    setView({ loading: true });
    try {
      const invoice = await loadInvoice(orderId, controller.signal);
      if (!controller.signal.aborted) setView({ invoice });
    } catch (error) {
      if (!controller.signal.aborted) reportFailure(error, false);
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
      if (!controller.signal.aborted) reportFailure(error, true);
    } finally {
      if (pdfRequest.current === controller) pdfRequest.current = null;
    }
  }

  return (
    <div className="invoice-access">
      <div className="invoice-actions">
        {selectedInvoice ? (
          <button type="button" className="outline-button" onClick={() => window.print()}>Print invoice</button>
        ) : <button type="button" className="outline-button" onClick={toggleInvoice}
          aria-expanded={open} aria-controls={sectionId} disabled={expired}>
          {open ? "Hide invoice" : "View invoice"}
        </button>}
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
        {!expired && (selectedInvoice || view?.invoice) && <InvoiceDetails invoice={selectedInvoice ?? view.invoice} />}
      </section>
    </div>
  );
}
