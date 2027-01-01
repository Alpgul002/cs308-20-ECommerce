import { useEffect, useRef, useState } from "react";
import { categoryWritesEnabled, changeCategory } from "./categoryApi.js";

const normalize = (name) => name.trim().replace(/\s+/g, " ");

export default function CategoryManagement({ categories, products, refreshing, onChanged, onAccessError }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const disabled = !categoryWritesEnabled || busy || refreshing;
  const occupied = (category) => category.productCount !== 0 ||
    products.some((product) => product.categorySlug === category.slug);

  useEffect(() => () => request.current?.abort(), []);

  async function submit(category) {
    if (disabled || request.current) return;
    const label = category ? category.name : normalize(name);
    if (category) {
      if (occupied(category) || !window.confirm(`Remove the empty category “${label}”? This cannot be undone.`)) return;
    } else {
      if (!label) return setError("Enter a category name.");
      if (categories.some((item) => normalize(item.name).toLowerCase() === label.toLowerCase())) {
        return setError("A category with this name already exists.");
      }
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      await changeCategory(category ? { slug: category.slug } : { name: label }, controller.signal);
      if (controller.signal.aborted) return;
      if (!category) setName("");
      onChanged(`${category ? "Removed" : "Created"} category “${label}”.`);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(failure.status)) return onAccessError(failure);
      setError(failure.status === 409
        ? (category ? "This category is still in use." : "A category with this name already exists.")
        : "Could not confirm the change. Check the category list before retrying.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <details className="category-management">
      <summary>Manage categories ({categories.length})</summary>
      {!categoryWritesEnabled && <p>Categories are read-only. Creation and removal are not available yet.</p>}
      <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
        {categoryWritesEnabled && <label>Category name
          <input value={name} disabled={disabled} onChange={(event) => { setName(event.target.value); setError(""); }} />
        </label>}
        <button className="primary-button" disabled={disabled}>Create category</button>
      </form>
      {busy && <p role="status">Saving category changes…</p>}
      {error && <p role="alert">{error}</p>}
      {!categories.length && <p>No categories yet.</p>}
      <ul>
        {categories.map((category) => (
          <li key={category.slug}>
            <span><strong>{category.name}</strong> · {category.productCount ?? "Unknown"} active {category.productCount === 1 ? "product" : "products"}</span>
            <button type="button" className="remove-product" disabled={disabled || occupied(category)}
              aria-label={`Remove category ${category.name}`} onClick={() => submit(category)}>Remove</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
