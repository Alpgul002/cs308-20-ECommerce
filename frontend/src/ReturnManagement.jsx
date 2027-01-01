import { useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";
import { actionsFor, decideReturn, loadReturns, returnManagementEnabled, statuses } from "./returnManagement.js";
import "./returnManagement.css";

const labels = { approve: "Approve", reject: "Reject", refund: "Issue refund" };

function RequestCard({ row, run }) {
  const [received, setReceived] = useState(false);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: row.currency });
  const amount = money.format(row.quantity * row.unitPriceCents / 100);
  const actions = actionsFor(row);
  const title = `Order #${row.orderId} · ${row.name} × ${row.quantity}`;

  function confirm(action) {
    if (window.confirm(`${labels[action]}?\n${title}\nRefund amount: ${amount}`)) run(row, action, received);
  }

  return (
    <article className="sales-return" aria-label={title}>
      <strong>{statuses[row.status]} · Request #{row.id}</strong>
      <h3>{title}</h3>
      <p>{row.customerName} · Purchased {new Date(row.purchasedAt).toLocaleDateString()}</p>
      <p>Paid {money.format(row.unitPriceCents / 100)} each · Refund amount <b>{amount}</b></p>
      {actions.includes("refund") && <label>
        <input type="checkbox" checked={received} onChange={(event) => setReceived(event.target.checked)} />
        I confirm receipt of all {row.quantity} returned units
      </label>}
      <div className="invoice-lookup">
        {actions.map((action) => <button key={action} className="outline-button"
          disabled={action === "refund" && !received} onClick={() => confirm(action)}>{labels[action]}</button>)}
      </div>
    </article>
  );
}

export default function ReturnManagement({ userId, onAccessError }) {
  const [state, setState] = useState({});
  const [filter, setFilter] = useState("");
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function run(row, action, received) {
    if (!returnManagementEnabled || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setState({ loading: true });
    try {
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== "sales_manager" || user.id !== userId) return onAccessError(403);
      if (action) await decideReturn(row, action, received, signal);
      if (signal.aborted) return;
      const rows = await loadReturns(signal);
      if (!signal.aborted) setState({ rows });
    } catch (error) {
      if (signal.aborted) return;
      if ([401, 403].includes(error.status)) return onAccessError(error.status);
      setState({ error: action ? "Reload requests to verify the latest decision before trying again." : "Could not load returns." });
    } finally {
      pending.current = null;
    }
  }

  const visible = state.rows?.filter((row) => !filter || filter === row.status);
  return (
    <section className="sales-invoices sales-returns" aria-labelledby="returns-heading">
      <h2 id="returns-heading">Returns and refunds</h2>
      {!returnManagementEnabled ? <p>Return management is not available yet.</p>
        : state.loading ? <p role="status">Updating returns…</p>
        : <>
          {state.error && <p role="alert">{state.error}</p>}
          <div className="invoice-lookup">
            {state.rows && <label>Return status
              <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="">All statuses</option>
                {Object.entries(statuses).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>}
            <button className="outline-button" onClick={() => run()}>
              {state.error ? "Retry" : state.rows ? "Refresh returns" : "View returns"}
            </button>
          </div>
          {visible?.length === 0 && <p role="status">{filter ? "No matching requests." : "No return requests."}</p>}
          {visible?.map((row) => <RequestCard key={row.id} row={row} run={run} />)}
        </>}
    </section>
  );
}
