import { useEffect, useRef, useState } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import { fetchJson } from "./api.js";
import { formatPrice } from "./cart.js";
import ProductArt from "./ProductArt.jsx";
import "./inventory.css";
import ProductRemovalDialog from "./ProductRemovalDialog.jsx";
import ProductCreationForm from "./ProductCreationForm.jsx";

function InventoryTable({ products, onRemove }) {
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
              <button type="button" className="remove-product" disabled={!onRemove}
                aria-label={`Remove product ${product.name} (${product.id})`}
                onClick={(event) => onRemove(product, event.currentTarget)}>Remove product</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InventoryList({ products, categories, initialSearch, onRemove, children }) {
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState("");
  const [availability, setAvailability] = useState("");
  const query = search.trim().toLowerCase();
  // The catalog returns all active products. Server search omits IDs.
  const matches = products.filter((product) =>
    (product.name.toLowerCase().includes(query) || product.id.toLowerCase().includes(query)) &&
    (!category || product.categorySlug === category) &&
    (!availability || (product.stock > 0) === (availability === "in"))
  );

  if (!products.length) return <>{children}<p role="status">No products in inventory yet.</p></>;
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
      {matches.length > 0 && <InventoryTable products={matches} onRemove={onRemove} />}
    </>
  );
}

export default function InventoryPage({ onBack, onSignIn, onCatalogChange }) {
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [selection, setSelection] = useState(null);
  const [removal, setRemoval] = useState(null);
  const addButton = useRef(null);
  const heading = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    if (!creating && addButton.current) addButton.current.focus();
  }, [creating]);

  function handleCreated({ id, name }) {
    setCreating(false);
    setRemoval(null);
    setCreated({ id, name });
    setState({ loading: true });
    setAttempt((value) => value + 1);
    onCatalogChange?.();
  }

  function finishRemoval(confirmed) {
    const { id, name } = selection.product;
    setSelection(null);
    setCreated(null);
    setRemoval({ id, name, confirmed });
    // Keep the filter controls mounted while the authoritative list reloads.
    setState((current) => ({
      ...current, refreshing: true, products: current.products.filter((item) => item.id !== id)
    }));
    setAttempt((value) => value + 1);
    onCatalogChange?.();
  }

  useEffect(() => { heading.current.focus(); }, [created, removal, state.denied, state.error]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // Both catalog endpoints are public, so they cannot signal an expired session.
      const { user } = await fetchJson("/api/auth/me", { signal });
      if (signal.aborted) return;
      if (user?.role !== "product_manager") {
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
  }, [attempt]);

  const expired = state.error?.status === 401;
  return (
    <main className="page-container inventory-page">
      {!creating && <button type="button" className="login-back" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> Back to store
      </button>}
      <p className="eyebrow">PRODUCT MANAGER</p>
      <h1 ref={heading} tabIndex={-1}>{creating ? "Add product" : "Inventory"}</h1>
      {state.categories?.length === 0 && <p>A category is required before products can be added.</p>}
      {creating && <ProductCreationForm categories={state.categories} onCreated={handleCreated} onSignIn={onSignIn}
        onCancel={() => setCreating(false)} />}
      {selection && <ProductRemovalDialog product={selection.product}
        onCancel={() => {
          selection.trigger.focus();
          setSelection(null);
        }}
        onResult={finishRemoval}
        onAccessError={(error) => {
          setSelection(null);
          setCreated(null);
          setRemoval(null);
          setState({ error, denied: error.status === 403 });
        }} />}
      <div hidden={creating}>
        {removal && (removal.confirmed
          ? <p className="inventory-success" role="status">Removed {removal.name} ({removal.id}).</p>
          : <p role="alert">{removal.name} ({removal.id}) was already removed or could not be found.</p>)}
        {created && <p className="inventory-success" role="status">Created {created.name} ({created.id}).</p>}
        {state.loading ? <p role="status">Loading inventory…</p>
          : state.denied ? <p role="alert">Only product managers can view inventory.</p>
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
          ) : <InventoryList products={state.products} categories={state.categories} initialSearch={created?.id ?? ""}
            onRemove={state.refreshing ? null : (product, trigger) => setSelection({ product, trigger })}>
            <button type="button" className="primary-button" ref={addButton}
              disabled={state.refreshing || !state.categories.length} onClick={() => setCreating(true)}>Add product</button>
          </InventoryList>}
      </div>
    </main>
  );
}
