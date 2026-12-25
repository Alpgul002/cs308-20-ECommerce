import { useEffect, useRef, useState } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import { fetchJson } from "./api.js";
import { formatPrice } from "./cart.js";
import ProductArt from "./ProductArt.jsx";
import "./inventory.css";

function InventoryTable({ products }) {
  return (
    <table className="inventory-table" aria-label="Inventory products">
      <thead>
        <tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Availability</th></tr>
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
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InventoryList({ products, categories }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [availability, setAvailability] = useState("");
  const query = search.trim().toLowerCase();
  // The catalog returns all active products. Server search omits IDs.
  const matches = products.filter((product) =>
    (product.name.toLowerCase().includes(query) || product.id.toLowerCase().includes(query)) &&
    (!category || product.categorySlug === category) &&
    (!availability || (product.stock > 0) === (availability === "in"))
  );

  if (!products.length) return <p role="status">No products in inventory yet.</p>;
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
      <p className="inventory-count" role="status">
        {matches.length ? `Showing ${matches.length} of ${products.length} products` : "No matching products. Try clearing your filters."}
      </p>
      {matches.length > 0 && <InventoryTable products={matches} />}
    </>
  );
}

export default function InventoryPage({ onBack, onSignIn }) {
  const heading = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ loading: true });
  useEffect(() => { heading.current.focus(); }, []);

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
      <button type="button" className="login-back" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> Back to store
      </button>
      <p className="eyebrow">PRODUCT MANAGER</p>
      <h1 ref={heading} tabIndex={-1}>Inventory</h1>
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
        ) : <InventoryList products={state.products} categories={state.categories} />}
    </main>
  );
}
