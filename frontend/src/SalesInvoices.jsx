import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import InvoiceActions, { invoiceError } from "./InvoiceActions.jsx";
import { loadInvoice } from "./invoice.js";
import InvoiceList from "./InvoiceList.jsx";
import { invoiceListingEnabled, listInvoices } from "./invoiceListing.js";
import "./salesInvoices.css";

export default function SalesInvoices({ userId, onSignIn, onAccessError }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState({});
  const [listing, setListing] = useState({});
  const pending = useRef(null);
  const selected = useRef(null);
  useEffect(() => {
    if (result.invoice && listing.rows) selected.current?.focus();
  }, [result.invoice, listing.rows]);
  useEffect(() => () => pending.current?.abort(), []);

  function clear() {
    pending.current?.abort();
    pending.current = null;
    setResult({});
    setListing({});
    setValue("");
  }

  function deny(status) {
    onAccessError?.(status);
    clear();
    setResult({ status });
  }

  async function lookup(id, range) {
    if (pending.current) return;
    if (!range && !/^[1-9][0-9]{0,9}$/.test(id)) {
      setResult({ invalid: true });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setValue(id);
    setResult(range ? {} : { loading: true });
    if (range) setListing({ loading: true });
    try {
      // Other roles can also read some invoices. Recheck the dashboard identity first.
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== "sales_manager" || user.id !== userId) {
        deny(403);
        return;
      }
      if (range) {
        const rows = await listInvoices(range, signal);
        if (!signal.aborted) setListing({ rows });
        return;
      }
      const invoice = await loadInvoice(Number(id), signal);
      if (!signal.aborted) setResult(invoice ? { invoice } : { status: 404 });
    } catch (error) {
      if (signal.aborted) return;
      if ([401, 403].includes(error.status)) deny(error.status);
      else if (range) setListing({ error: true });
      else setResult({ status: error.status || 500 });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const denied = result.status === 401 || result.status === 403;
  return (
    <section className="sales-invoices" aria-labelledby="sales-invoices-title">
      <h2 id="sales-invoices-title">Invoices</h2>
      {!denied && invoiceListingEnabled && (
        <InvoiceList listing={listing} busy={listing.loading || result.loading}
          onSearch={(range) => lookup("", range)} onSelect={(id) => lookup(id)} onClear={clear} />
      )}
      {!denied && <form onSubmit={(event) => { event.preventDefault(); lookup(value); }} className="invoice-lookup">
        <label>Order ID
          <input inputMode="numeric" autoComplete="off" value={value} onChange={(event) => { clear(); setValue(event.target.value); }}
            aria-invalid={Boolean(result.invalid)} aria-describedby={result.invalid ? "order-id-error" : undefined} />
        </label>
        <button className="primary-button" disabled={result.loading || listing.loading}>
          {result.status && result.status !== 404 ? "Try again" : "Find invoice"}
        </button>
      </form>}
      {result.invalid && <p id="order-id-error" role="alert">Enter 1–10 digits without a leading zero.</p>}
      {result.loading && <p role="status">Loading invoice…</p>}
      {result.status && <p role="alert">{invoiceError(result, false)}</p>}
      {result.status === 401 && <button className="outline-button" onClick={onSignIn}>Sign in again</button>}
      {result.invoice && <div className="selected-invoice" ref={selected} tabIndex={-1}>
        <InvoiceActions key={result.invoice.orderId} orderId={result.invoice.orderId}
          selectedInvoice={result.invoice} onAccessError={deny} />
      </div>}
    </section>
  );
}
