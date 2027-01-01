import { useState } from "react";

const emptyRange = { startDate: "", endDate: "" };

export default function InvoiceList({ listing, busy, onSearch, onSelect, onClear }) {
  const [range, setRange] = useState(emptyRange);
  const invalid = range.startDate && range.endDate && range.startDate > range.endDate;

  function edit(event) {
    setRange({ ...range, [event.target.name]: event.target.value });
    onClear();
  }

  return (
    <section className="invoice-list" aria-label="Invoices by purchase date">
      <h3>Purchase dates (UTC)</h3>
      <form className="invoice-lookup" onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) onSearch(range);
      }}>
        <label>Start date
          <input type="date" name="startDate" value={range.startDate} onChange={edit} max="9999-12-31" />
        </label>
        <label>End date
          <input type="date" name="endDate" value={range.endDate} onChange={edit} max="9999-12-31"
            aria-invalid={Boolean(invalid)} />
        </label>
        <button className="primary-button" disabled={busy || Boolean(invalid)}>
          {listing.error ? "Retry" : "List invoices"}
        </button>
        <button type="button" className="outline-button" onClick={() => {
          setRange(emptyRange);
          onClear();
        }}>Clear dates</button>
      </form>
      {invalid && <p role="alert">End date must be on or after start date.</p>}
      {listing.loading && <p role="status">Loading invoices…</p>}
      {listing.error && <p role="alert">Could not load invoices. Please retry.</p>}
      {listing.rows?.length === 0 && <p role="status">No invoices found for these dates.</p>}
      {listing.rows?.map((row) => (
        <article key={row.orderId} className="invoice-summary">
          <div><strong>{row.number}</strong><br />Order #{row.orderId}</div>
          <div>{row.customerName}<br /><time dateTime={row.purchasedAt}>{row.purchasedAt.slice(0, 10)}</time></div>
          <strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: row.currency }).format(row.totalCents / 100)}</strong>
          <button className="outline-button" disabled={busy} aria-label={`View invoice ${row.number}`}
            onClick={() => onSelect(String(row.orderId))}>View invoice</button>
        </article>
      ))}
    </section>
  );
}
