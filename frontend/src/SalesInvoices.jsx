import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import InvoiceActions, { invoiceError } from "./InvoiceActions.jsx";
import { loadInvoice } from "./invoice.js";
import "./salesInvoices.css";

export default function SalesInvoices({ userId, onSignIn }) {
  const [value, setValue] = useState("");
  const [result, setResult] = useState({});
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  function edit(event) {
    pending.current?.abort();
    pending.current = null;
    setResult({});
    setValue(event.target.value);
  }

  async function lookup(event) {
    event.preventDefault();
    if (pending.current) return;
    if (!/^[1-9][0-9]{0,9}$/.test(value)) {
      setResult({ invalid: true });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setResult({ loading: true });
    try {
      // Other roles can also read some invoices. Recheck the dashboard identity first.
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== "sales_manager" || user.id !== userId) {
        setResult({ status: 403 });
        return;
      }
      const invoice = await loadInvoice(Number(value), signal);
      if (!signal.aborted) setResult(invoice ? { invoice } : { status: 404 });
    } catch (error) {
      if (!signal.aborted) setResult({ status: error.status || 500 });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const denied = result.status === 401 || result.status === 403;
  return (
    <section className="sales-invoices" aria-labelledby="sales-invoices-title">
      <h2 id="sales-invoices-title">Invoices</h2>
      {!denied && <form onSubmit={lookup} className="invoice-lookup">
        <label>Order ID
          <input inputMode="numeric" autoComplete="off" value={value} onChange={edit}
            aria-invalid={Boolean(result.invalid)} aria-describedby={result.invalid ? "order-id-error" : undefined} />
        </label>
        <button className="primary-button" disabled={result.loading}>
          {result.status && result.status !== 404 ? "Try again" : "Find invoice"}
        </button>
      </form>}
      {result.invalid && <p id="order-id-error" role="alert">Enter 1–10 digits without a leading zero.</p>}
      {result.loading && <p role="status">Loading invoice…</p>}
      {result.status && <p role="alert">{invoiceError(result, false)}</p>}
      {result.status === 401 && <button className="outline-button" onClick={onSignIn}>Sign in again</button>}
      {result.invoice && <InvoiceActions key={result.invoice.orderId} orderId={result.invoice.orderId}
        selectedInvoice={result.invoice} onAccessError={(status) => setResult({ status })} />}
    </section>
  );
}
