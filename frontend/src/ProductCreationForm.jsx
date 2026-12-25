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

export default function ProductCreationForm({ categories, onCreated, onCancel, onSignIn }) {
  const form = useRef(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);
  const [art, setArt] = useState({ imageKey: artwork[0], accent: accents[0] });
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
    submitting.current = true;
    setPending(true);
    setFailure(null);
    try {
      const result = await sendJson("/api/products", "POST", product);
      if (!result.product?.id) throw new Error("Creation could not be confirmed. Check inventory before retrying.");
      onCreated(result.product);
    } catch (error) {
      submitting.current = false;
      setPending(false);
      setFailure(error);
    }
  }

  return (
    <form ref={form} className="creation-form" aria-label="Add product" noValidate onSubmit={submit}>
      <p>All fields are required unless marked optional. The store assigns the product ID.</p>
      <fieldset disabled={pending || expired || denied}>
        <legend>Product details</legend>
        <div className="creation-grid">
          <Field name="name" label="Product name" errors={errors} autoFocus />
          <Field name="categorySlug" label="Category" errors={errors}>
            <option value="">Select a category</option>
            {categories.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
          </Field>
          <Field name="brand" label="Brand" errors={errors} />
          <Field name="model" label="Model" errors={errors} />
          <Field name="serialNumber" label="Serial number" errors={errors} />
          <Field name="distributor" label="Distributor" errors={errors} />
        </div>
        <Field name="description" label="Description" errors={errors} maxLength={textLimits.description} />
      </fieldset>
      <fieldset disabled={pending || expired || denied}>
        <legend>Stock and warranty</legend>
        <div className="creation-grid">
          <Field name="stock" label="Initial stock" inputMode="numeric" errors={errors} />
          <Field name="warrantyMonths" label="Warranty months" inputMode="numeric" errors={errors} />
          <Field name="warrantyStatus" label="Warranty status" errors={errors} />
        </div>
      </fieldset>
      <fieldset disabled={pending || expired || denied}>
        <legend>Initial pricing</legend>
        <p>Sales managers handle later price changes. Leave cost blank to use half the price, rounded down to the cent.</p>
        <div className="creation-grid">
          <Field name="priceCents" label="Initial price (USD)" inputMode="decimal" errors={errors} />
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
      {failure && <p role="alert" tabIndex={-1}>{expired ? "Your session expired. Sign in again to create products."
        : denied ? "Only product managers can create products." : failure.message}</p>}
      <div className="creation-actions">
        <button type="button" className="outline-button" disabled={pending} onClick={onCancel}>Cancel</button>
        {expired ? <button type="button" className="primary-button" onClick={onSignIn}>Sign in again</button>
          : !denied && <button type="submit" className="primary-button" disabled={pending}>
            {pending ? "Creating…" : "Create product"}
          </button>}
      </div>
    </form>
  );
}
