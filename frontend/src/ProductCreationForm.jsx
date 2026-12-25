import { useEffect, useRef, useState } from "react";
import { sendJson } from "./api.js";
import { accents, artwork, textLimits, validateProduct } from "./productCreation.js";
import ProductArt from "./ProductArt.jsx";
import "./productCreation.css";

function Field({ name, label, errors, optional, children, ...props }) {
  const error = errors[name];
  const attributes = {
    id: name, name, required: !optional, "aria-invalid": Boolean(error),
    "aria-describedby": error ? name + "-error" : undefined, ...props
  };
  return (
    <div className="creation-field">
      <label htmlFor={name}>{label}{optional && " (optional)"}</label>
      {children ? <select {...attributes}>{children}</select>
        : name === "description" ? <textarea {...attributes} rows={3} />
        : <input {...attributes} maxLength={textLimits[name]} />}
      {error && <span id={name + "-error"}>{error}</span>}
    </div>
  );
}

// Creates a product, or edits the details of `product` when it is given. Stock and price have
// their own controls, so the edit form leaves them out.
export default function ProductCreationForm({ categories, product: original, onCreated, onCancel, onSignIn }) {
  const form = useRef(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);
  const [art, setArt] = useState({
    imageKey: original?.imageKey ?? artwork[0], accent: original?.accent ?? accents[0]
  });
  const title = original ? "Edit product" : "Add product";
  const expired = failure?.status === 401;
  const denied = failure?.status === 403;
  const errors = failure?.fields ?? {};

  useEffect(() => {
    if (failure) {
      const target = form.current.querySelector('[aria-invalid="true"], [role="alert"]');
      target?.focus();
    }
  }, [failure]);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || expired || denied) return;
    const draft = Object.fromEntries(new FormData(form.current));
    const { product, fields } = validateProduct(draft, categories);
    if (Object.keys(fields).length) {
      setFailure({ fields, message: "Check the highlighted fields." });
      return;
    }
    // An edit sends only what changed, so it cannot overwrite another manager's newer change.
    const changes = original && Object.fromEntries(Object.entries(product).filter(([key, value]) => value !== original[key]));
    if (original && !Object.keys(changes).length) {
      setFailure({ message: "Nothing has changed yet." });
      return;
    }
    submitting.current = true;
    setPending(true);
    setFailure(null);
    try {
      const result = original
        ? await sendJson(`/api/products/${encodeURIComponent(original.id)}`, "PATCH", changes)
        : await sendJson("/api/products", "POST", product);
      if (!result.product?.id) {
        throw new Error(`${original ? "The change" : "Creation"} could not be confirmed. Check inventory before retrying.`);
      }
      onCreated(result.product);
    } catch (error) {
      submitting.current = false;
      setPending(false);
      setFailure(error);
    }
  }

  return (
    <form ref={form} className="creation-form" aria-label={title} noValidate onSubmit={submit}>
      <p>All fields are required unless marked optional. {original ? `Product ID: ${original.id}.` : "The store assigns the product ID."}</p>
      <fieldset disabled={pending || expired || denied}>
        <legend>Product details</legend>
        <div className="creation-grid">
          <Field name="name" label="Product name" errors={errors} defaultValue={original?.name} autoFocus />
          <Field name="categorySlug" label="Category" errors={errors} defaultValue={original?.categorySlug}>
            <option value="">Select a category</option>
            {categories.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
          </Field>
          <Field name="brand" label="Brand" errors={errors} defaultValue={original?.brand} />
          <Field name="model" label="Model" errors={errors} defaultValue={original?.model} />
          <Field name="serialNumber" label="Serial number" errors={errors} defaultValue={original?.serialNumber} />
          <Field name="distributor" label="Distributor" errors={errors} defaultValue={original?.distributor} />
        </div>
        <Field name="description" label="Description" errors={errors} maxLength={textLimits.description}
          defaultValue={original?.description} />
      </fieldset>
      <fieldset disabled={pending || expired || denied}>
        <legend>{original ? "Warranty" : "Stock and warranty"}</legend>
        <div className="creation-grid">
          {!original && <Field name="stock" label="Initial stock" inputMode="numeric" errors={errors} />}
          <Field name="warrantyMonths" label="Warranty months" inputMode="numeric" errors={errors}
            defaultValue={original?.warrantyMonths} />
          <Field name="warrantyStatus" label="Warranty status" errors={errors} defaultValue={original?.warrantyStatus} />
        </div>
      </fieldset>
      <fieldset disabled={pending || expired || denied}>
        <legend>{original ? "Cost" : "Initial pricing"}</legend>
        <p>{original
          ? "Leave blank to keep the current cost. Orders already placed keep the cost they were sold at."
          : "Sales managers handle later price changes. Leave cost blank to use half the price, rounded down to the cent."}</p>
        <div className="creation-grid">
          {!original && <Field name="priceCents" label="Initial price (USD)" inputMode="decimal" errors={errors} />}
          <Field name="costCents" label="Unit cost (USD)" inputMode="decimal" optional errors={errors} />
        </div>
      </fieldset>
      <fieldset disabled={pending || expired || denied}>
        <legend>Product artwork</legend>
        <div className="creation-art">
          <ProductArt product={art} variant="mini" />
          <div className="creation-grid">
            {[["imageKey", "Artwork", artwork], ["accent", "Accent", accents]].map(([key, label, options]) => (
              <Field key={key} name={key} label={label} optional errors={errors}
                value={art[key]} onChange={(e) => setArt({ ...art, [key]: e.target.value })}>
                {options.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
              </Field>
            ))}
          </div>
        </div>
      </fieldset>
      {failure && <p role="alert" tabIndex={-1}>{expired ? `Your session expired. Sign in again to ${original ? "edit" : "create"} products.`
        : denied ? `Only product managers can ${original ? "edit" : "create"} products.` : failure.message}</p>}
      <div className="creation-actions">
        <button type="button" className="outline-button" disabled={pending} onClick={onCancel}>Cancel</button>
        {expired ? <button type="button" className="primary-button" onClick={onSignIn}>Sign in again</button>
          : !denied && <button type="submit" className="primary-button" disabled={pending}>
            {original ? (pending ? "Saving…" : "Save changes") : (pending ? "Creating…" : "Create product")}
          </button>}
      </div>
    </form>
  );
}
