import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { fetchJson } from "./api.js";
import PriceManagementPage from "./PriceManagementPage.jsx";
import { financialReportsEnabled } from "./financialReports.js";
import FinancialReport from "./FinancialReport.jsx";
import DiscountManagement from "./DiscountManagement.jsx";
import ReturnManagement from "./ReturnManagement.jsx";
import { returnManagementEnabled } from "./returnManagement.js";
import SalesInvoices from "./SalesInvoices.jsx";
import "./inventory.css";

function CatalogSummary({ products }) {
  const available = products.filter(({ stock }) => stock > 0).length;
  return (
    <dl className="sales-summary" aria-label="Catalog summary">
      <div><dt>Active products</dt><dd>{products.length}</dd></div>
      <div><dt>In stock</dt><dd>{available}</dd></div>
      <div><dt>Out of stock</dt><dd>{products.length - available}</dd></div>
    </dl>
  );
}

export default function SalesDashboard(props) {
  const [prices, setPrices] = useState(false);
  const [applied, setApplied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({});
  const heading = useRef(null);

  useEffect(() => {
    if (prices) return;
    heading.current.focus();
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== "sales_manager") {
        setState({ error: 403 });
        return;
      }
      const { products } = await fetchJson("/api/products?sort=name", { signal });
      if (!signal.aborted) setState({ products, userId: user.id });
    }
    load().catch((error) => {
      if (!signal.aborted) setState({ error: error.status || 500 });
    });
    return () => controller.abort();
  }, [attempt, prices]);

  if (prices) return <PriceManagementPage {...props} />;
  return (
    <main className="page-container inventory-page sales-dashboard">
      <button className="login-back" onClick={props.onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> Back to store
      </button>
      <p className="eyebrow">SALES MANAGER</p>
      <h1 ref={heading} tabIndex={-1}>Sales dashboard</h1>
      {state.error === 403 ? <p role="alert">Only sales managers can access this dashboard.</p>
        : state.error === 401 ? <div className="inventory-error">
          <p role="alert">Your session expired.</p>
          <button className="login-trigger" onClick={props.onSignIn}>Sign in again</button>
        </div>
        : state.error ? <div className="inventory-error">
          <p role="alert">Could not load the catalog summary.</p>
          <button className="login-trigger" onClick={() => {
            setState({});
            setAttempt((value) => value + 1);
          }}>Retry</button>
        </div>
        : state.products ? <>
          <CatalogSummary products={state.products} />
          <button className="primary-button" onClick={() => setPrices(true)}>
            Manage prices <ArrowRight size={16} aria-hidden="true" />
          </button>
          {applied && <p role="status">Discount applied. Prices refreshed.</p>}
          <DiscountManagement products={state.products} onAccessError={(error) => setState({ error })}
            onRefresh={(confirmed) => {
              setApplied(confirmed);
              setState({});
              setAttempt((value) => value + 1);
              props.onCatalogChange?.();
            }} />
          <FinancialReport key={`report-${state.userId}`} userId={state.userId} onAccessError={(error) => setState({ error })} />
          <SalesInvoices key={state.userId} userId={state.userId} onSignIn={props.onSignIn}
            onAccessError={financialReportsEnabled || returnManagementEnabled ? (error) => setState({ error }) : undefined} />
          <ReturnManagement key={`returns-${state.userId}`} userId={state.userId} onAccessError={(error) => setState({ error })} />
        </> : <p role="status">Loading catalog summary…</p>}
    </main>
  );
}
