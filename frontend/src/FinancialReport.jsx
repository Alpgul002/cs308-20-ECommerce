import { useEffect, useRef, useState } from "react";
import { formatPrice } from "./cart.js";
import { financialReportsEnabled, loadReport } from "./financialReports.js";
import "./financialReport.css";

const blank = { startDate: "", endDate: "" };
const tone = (value) => value < 0 ? "loss" : value > 0 ? "gain" : "even";

function DailyChart({ days, field, title }) {
  const [index, setIndex] = useState(null);
  const values = days.map((day) => day[field]);
  const low = values.reduce((min, value) => Math.min(min, value), 0);
  const high = values.reduce((max, value) => Math.max(max, value), 0) || (low === 0 ? 100 : 0);
  const span = high - low;
  const y = (value) => 100 * (high - value) / span;
  const step = 100 / days.length;
  const current = index ?? days.length - 1;
  const description = `${days[current].date} · ${formatPrice(values[current])}`;

  function point(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const position = Math.floor((event.clientX - box.left) / box.width * days.length);
    setIndex(Math.max(0, Math.min(days.length - 1, position)));
  }

  return (
    <figure className="daily-chart">
      <figcaption>{title}</figcaption>
      <div className="chart-area">
        <div className="chart-scale" aria-hidden="true">
          <span>{formatPrice(high)}</span>
          {high > 0 && low < 0 && y(0) > 12 && y(0) < 88 &&
            <span style={{ top: y(0) + "%" }}>$0</span>}
          <span>{formatPrice(high - span)}</span>
        </div>
        <div className="chart-plot" role="slider" tabIndex={0} aria-label={title + " by day"}
          aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={current + 1} aria-valuetext={description}
          onPointerMove={point} onPointerDown={point}
          onPointerLeave={(event) => { if (!event.currentTarget.matches(":focus")) setIndex(null); }}
          onFocus={() => setIndex(current)} onBlur={() => setIndex(null)}
          onKeyDown={(event) => {
            const next = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1,
              ArrowUp: current + 1, Home: 0, End: days.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setIndex(Math.max(0, Math.min(days.length - 1, next)));
          }}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={`M0 ${y(0)} H100`} stroke="#898798" vectorEffect="non-scaling-stroke" />
            {values.map((value, i) => (
              <rect key={days[i].date} x={(i + 0.15) * step} y={y(Math.max(0, value))}
                width={step * 0.7} height={100 * Math.abs(value) / span}
                className={field === "profitCents" ? tone(value) : "revenue"}
                opacity={index === null || i === index ? 1 : 0.55} />
            ))}
          </svg>
          {index !== null && <span role="tooltip">{description}</span>}
        </div>
        <div className="chart-dates"><span>{days[0].date}</span>{days.length > 1 && <span>{days.at(-1).date}</span>}</div>
      </div>
    </figure>
  );
}

function Results({ report: { totals, days } }) {
  return <>
    <dl className="sales-summary">
      <div><dt>Total revenue</dt><dd>{formatPrice(totals.revenueCents)}</dd></div>
      <div><dt>Product costs</dt><dd>{formatPrice(totals.costCents)}</dd></div>
      <div><dt>{totals.profitCents < 0 ? "Net loss" : "Net profit"}</dt>
        <dd className={tone(totals.profitCents)}>{formatPrice(totals.profitCents)}</dd></div>
    </dl>
    <p className="report-key"><span>Revenue</span><span className="gain">Profit</span><span className="loss">Loss</span></p>
    <DailyChart days={days} field="revenueCents" title="Daily revenue" />
    <DailyChart days={days} field="profitCents" title="Daily profit / loss" />
    <details><summary>Daily figures</summary>
      <table aria-label="Daily financial figures"><thead><tr><th>Date</th><th>Revenue</th><th>Cost</th><th>Profit / loss</th></tr></thead>
        <tbody>{days.map((day) => <tr key={day.date}><th scope="row">{day.date}</th>
          <td>{formatPrice(day.revenueCents)}</td><td>{formatPrice(day.costCents)}</td>
          <td>{formatPrice(day.profitCents)}</td></tr>)}</tbody>
      </table>
    </details>
  </>;
}

export default function FinancialReport({ userId, onAccessError }) {
  const [range, setRange] = useState(blank);
  const [state, setState] = useState({});
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const invalid = range.endDate && range.startDate > range.endDate;
  function edit(next) {
    request.current?.abort();
    request.current = null;
    setRange(next);
    setState({});
  }

  async function submit(event) {
    event.preventDefault();
    if (!financialReportsEnabled || request.current || invalid || !range.startDate || !range.endDate) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ loading: true });
    try {
      const report = await loadReport(range, userId, controller.signal);
      if (!controller.signal.aborted) setState({ report });
    } catch (error) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(error.status)) onAccessError(error.status);
      else setState({ error: true });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <details className="financial-report">
      <summary>Financial reports</summary>
      {!financialReportsEnabled ? <p>Financial reports are not available yet.</p> : <>
        <form className="invoice-lookup" onSubmit={submit}>
          {["startDate", "endDate"].map((key) => (
            <label key={key}>{key === "startDate" ? "Start date (UTC)" : "End date (UTC)"}
              <input type="date" required max="9999-12-31" value={range[key]}
                onChange={(event) => edit({ ...range, [key]: event.target.value })} />
            </label>
          ))}
          <button className="primary-button" disabled={state.loading || Boolean(invalid)}>{state.error ? "Retry" : "Run report"}</button>
          <button className="outline-button" type="button" onClick={() => edit(blank)}>Reset dates</button>
        </form>
        {invalid && <p role="alert">End date must be on or after start date.</p>}
        {state.loading && <p role="status">Loading financial report…</p>}
        {state.error && <p role="alert">Could not load a complete financial report.</p>}
        {state.report === null && <p role="status">No transactions for these dates.</p>}
        {state.report && <Results report={state.report} />}
      </>}
    </details>
  );
}
