import { useEffect, useRef, useState } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import { fetchJson } from "./api.js";
import { formatPrice } from "./cart.js";
import ProductArt from "./ProductArt.jsx";
import "./inventory.css";
import CategoryManagement from "./CategoryManagement.jsx";
import ProductChangeDialog from "./ProductChangeDialog.jsx";
import ProductRemovalDialog from "./ProductRemovalDialog.jsx";
import ProductCreationForm from "./ProductCreationForm.jsx";

// PDF items 11 and 12: the product manager runs the stock, the sales manager sets the prices.
const MODES = {
  inventory: {
    role: "product_manager", eyebrow: "PRODUCT MANAGER", title: "Inventory",
    denied: "Only product managers can view inventory."
  },
  prices: {
    role: "sales_manager", eyebrow: "SALES MANAGER", title: "Prices",
    denied: "Only sales managers can change prices."
  }
};

function InventoryTable({ products, actions, disabled }) {
  return (
    <table className="inventory-table" aria-label="Inventory products">
      <thead>
        <tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Availability</th><th>Actions</th></tr>
      </thead>
      <tbody>
        {products.map((product) => (
          <tr key={product.id}>
            <th scope="row">
              <div className="inventory-product">
                <ProductArt product={product} variant="mini" />
                <div>{product.name}<small>{product.id} · {product.brand} {product.model}</small></div>
              </div>
            </th>
            <td data-label="Category">{product.categoryName}</td>
            <td data-label="Price">{formatPrice(product.priceCents)}</td>
            <td data-label="Stock">{product.stock}</td>
            <td data-label="Availability">
              <span className={product.stock ? "inventory-available" : "inventory-out"}>
                {product.stock ? "In stock" : "Out of stock"}
              </span>
            </td>
            <td data-label="Actions">
              <div className="inventory-actions">
                {actions.map(({ label, danger, run }) => (
                  <button key={label} type="button" className={danger ? "remove-product" : "edit-product"} disabled={disabled}
                    aria-label={`${label} ${product.name} (${product.id})`}
                    onClick={(event) => run(product, event.currentTarget)}>{label}</button>
                ))}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InventoryList({ products, categories, initialSearch, actions, disabled, categoryPanel, children }) {
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState("");
  const [availability, setAvailability] = useState("");
  useEffect(() => {
    if (category && !categories.some((item) => item.slug === category)) setCategory("");
  }, [category, categories]);
  const query = search.trim().toLowerCase();
  // The catalog returns all active products. Server search omits IDs.
  const matches = products.filter((product) =>
    (product.name.toLowerCase().includes(query) || product.id.toLowerCase().includes(query)) &&
    (!category || product.categorySlug === category) &&
    (!availability || (product.stock > 0) === (availability === "in"))
  );

  if (!products.length) return <>{children}{categoryPanel}<p role="status">No products in inventory yet.</p></>;
  return (
    <>
      <div className="inventory-filters" role="search" aria-label="Filter inventory">
        <label>Search products
          <input type="search" placeholder="Product name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        </label>
        <label>Availability
          <select value={availability} onChange={(e) => setAvailability(e.target.value)}>
            <option value="">All stock levels</option>
            <option value="in">In stock</option>
            <option value="out">Out of stock</option>
          </select>
        </label>
        <button type="button" className="login-trigger" disabled={!search && !category && !availability}
          onClick={() => { setSearch(""); setCategory(""); setAvailability(""); }}>Clear filters</button>
      </div>
      <div className="inventory-toolbar">
        <p className="inventory-count" role="status">
          {matches.length ? `Showing ${matches.length} of ${products.length} products` : "No matching products. Try clearing your filters."}
        </p>
        {children}
      </div>
      {categoryPanel}
      {matches.length > 0 && <InventoryTable products={matches} actions={actions} disabled={disabled} />}
    </>
  );
}

export default function InventoryPage({ mode = "inventory", onBack, onSignIn, onCatalogChange }) {
  const { role, eyebrow, title, denied } = MODES[mode];
  // The open form: {} adds a product, { product } edits one.
  const [form, setForm] = useState(null);
  const [selection, setSelection] = useState(null);
  // What the last action did: { text, problem, createdId }.
  const [result, setResult] = useState(null);
  const addButton = useRef(null);
  const heading = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    if (!form && addButton.current) addButton.current.focus();
  }, [form]);

  function closeDialog() {
    selection.trigger.focus();
    setSelection(null);
  }

  function handleCreated({ id, name }) {
    setForm(null);
    setResult({ text: `Created ${name} (${id}).`, createdId: id });
    setState({ loading: true });
    setAttempt((value) => value + 1);
    onCatalogChange?.();
  }

  // Shows the change at once and keeps the filters mounted while the authoritative list reloads.
  function finishChange(result, update) {
    setForm(null);
    setSelection(null);
    setResult(result);
    setState((current) => ({ ...current, refreshing: true, products: update(current.products) }));
    setAttempt((value) => value + 1);
    onCatalogChange?.();
  }

  const without = (id) => (products) => products.filter((item) => item.id !== id);
  const replacing = (product) => (products) => products.map((item) => item.id === product.id ? product : item);

  function finishRemoval(confirmed) {
    const { id, name } = selection.product;
    finishChange(confirmed ? { text: `Removed ${name} (${id}).` }
      : { text: `${name} (${id}) was already removed or could not be found.`, problem: true }, without(id));
  }

  function failAccess(error) {
    setSelection(null);
    setResult(null);
    setState({ error, denied: error.status === 403 });
  }

  const open = (action) => (product, trigger) => setSelection({ action, product, trigger });
  const actions = mode === "prices" ? [{ label: "Change price", run: open("price") }] : [
    { label: "Change stock", run: open("stock") },
    { label: "Edit details", run: (product) => setForm({ product }) },
    { label: "Remove product", danger: true, run: open("remove") }
  ];

  useEffect(() => { heading.current.focus(); }, [result, state.denied, state.error]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // Both catalog endpoints are public, so they cannot signal an expired session.
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== role) {
        setState({ denied: true });
        return;
      }
      const [{ products }, { categories }] = await Promise.all([
        fetchJson("/api/products?sort=name", { signal }),
        fetchJson("/api/categories", { signal })
      ]);
      if (!signal.aborted) setState({ products, categories });
    }
    load().catch((error) => {
      if (!signal.aborted) setState({ error, denied: error.status === 403 });
    });
    return () => controller.abort();
  }, [attempt, role]);

  const expired = state.error?.status === 401;
  return (
    <main className="page-container inventory-page">
      {!form && <button type="button" className="login-back" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> Back to store
      </button>}
      <p className="eyebrow">{eyebrow}</p>
      <h1 ref={heading} tabIndex={-1}>{form ? (form.product ? "Edit product" : "Add product") : title}</h1>
      {mode === "inventory" && state.categories?.length === 0 && <p>A category is required before products can be added.</p>}
      {form && <ProductCreationForm categories={state.categories} product={form.product} onSignIn={onSignIn}
        onCreated={(saved) => form.product
          ? finishChange({ text: `Saved ${saved.name} (${saved.id}).` }, replacing(saved)) : handleCreated(saved)}
        onCancel={() => setForm(null)} />}
      {selection?.action === "remove" && <ProductRemovalDialog product={selection.product}
        onCancel={closeDialog} onResult={finishRemoval} onAccessError={failAccess} />}
      {(selection?.action === "stock" || selection?.action === "price") && (
        <ProductChangeDialog product={selection.product} field={selection.action}
          onCancel={closeDialog}
          onSaved={(saved) => finishChange({
            text: selection.action === "price"
              ? `${saved.name} (${saved.id}) now costs ${formatPrice(saved.priceCents)}.`
              : `${saved.name} (${saved.id}) now has ${saved.stock} in stock.`
          }, replacing(saved))}
          onMissing={() => finishRemoval(false)}
          onUnconfirmed={() => finishChange({
            text: `The change to ${selection.product.name} could not be confirmed. Check the list before trying again.`, problem: true
          }, (products) => products)}
          onAccessError={failAccess} />
      )}
      <div hidden={Boolean(form)}>
        {result && (result.problem ? <p role="alert">{result.text}</p>
          : <p className="inventory-success" role="status">{result.text}</p>)}
        {state.loading ? <p role="status">Loading inventory…</p>
          : state.denied ? <p role="alert">{denied}</p>
          : state.error ? (
            <div className="inventory-error">
              <p role="alert">{expired ? "Your session expired." : "Could not load inventory. Please try again."}</p>
              <button type="button" className="login-trigger" onClick={expired ? onSignIn : () => {
                setState({ loading: true });
                setAttempt((value) => value + 1);
              }}>
                <RotateCw size={14} aria-hidden="true" /> {expired ? "Sign in again" : "Retry"}
              </button>
            </div>
          ) : <InventoryList products={state.products} categories={state.categories} initialSearch={result?.createdId ?? ""}
            actions={actions} disabled={state.refreshing}
            categoryPanel={mode === "inventory" && !form && (
              <CategoryManagement categories={state.categories} products={state.products} refreshing={state.refreshing}
                onChanged={(text) => finishChange({ text }, (products) => products)} onAccessError={failAccess} />
            )}>
            {mode === "inventory" && <button type="button" className="primary-button" ref={addButton}
              disabled={state.refreshing || !state.categories.length} onClick={() => setForm({})}>Add product</button>}
          </InventoryList>}
      </div>
    </main>
  );
}
