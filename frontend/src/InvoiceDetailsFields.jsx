// SCRUM-45: invoice type and billing identity on the checkout page.
const TYPES = [
  { value: "individual", label: "Individual", hint: "For personal purchases" },
  { value: "corporate", label: "Corporate", hint: "For a company, with tax number" }
];

function Field({ id, label, error, inputRef, ...input }) {
  return (
    <>
      <label className="checkout-field">
        {label}
        <input ref={inputRef} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} {...input} />
      </label>
      {error && <p id={`${id}-error`} className="checkout-error" role="alert">{error}</p>}
    </>
  );
}

export default function InvoiceDetailsFields({ value, onChange, errors, accountName, fieldRefs }) {
  const update = (key) => (event) => onChange({ ...value, [key]: event.target.value });
  const corporate = value.type === "corporate";

  return (
    <div className="invoice-details">
      <fieldset className="invoice-type">
        <legend>Invoice type</legend>
        {TYPES.map((type) => (
          <label key={type.value} className="invoice-type-option">
            <input type="radio" name="invoiceType" value={type.value} checked={value.type === type.value}
              onChange={() => onChange({ ...value, type: type.value })} />
            <span><strong>{type.label}</strong><small>{type.hint}</small></span>
          </label>
        ))}
      </fieldset>

      {corporate ? (
        <>
          <Field id="invoice-name" label="Company title" value={value.name} onChange={update("name")}
            autoComplete="organization" maxLength={150} error={errors.invoiceName} inputRef={fieldRefs.invoiceName} />
          <div className="invoice-field-row">
            <div>
              <Field id="invoice-tax-id" label="Tax number (VKN)" value={value.taxId} onChange={update("taxId")}
                inputMode="numeric" maxLength={10} error={errors.invoiceTaxId} inputRef={fieldRefs.invoiceTaxId} />
            </div>
            <div>
              <Field id="invoice-tax-office" label="Tax office" value={value.taxOffice} onChange={update("taxOffice")}
                maxLength={100} error={errors.invoiceTaxOffice} inputRef={fieldRefs.invoiceTaxOffice} />
            </div>
          </div>
        </>
      ) : (
        <>
          <Field id="invoice-name" label="Name on invoice" value={value.name} onChange={update("name")}
            placeholder={accountName} autoComplete="name" maxLength={100} error={errors.invoiceName}
            inputRef={fieldRefs.invoiceName} />
          <Field id="invoice-tax-id" label="Turkish ID number (TCKN, optional)" value={value.taxId} onChange={update("taxId")}
            inputMode="numeric" maxLength={11} error={errors.invoiceTaxId} inputRef={fieldRefs.invoiceTaxId} />
        </>
      )}

      <label className="invoice-same-address">
        <input type="checkbox" checked={value.sameAsDelivery !== false}
          onChange={(event) => onChange({ ...value, sameAsDelivery: event.target.checked })} />
        Billing address is the same as the delivery address
      </label>
      {value.sameAsDelivery === false && (
        <>
          <label className="checkout-field">
            Billing address
            <textarea ref={fieldRefs.billingAddress} value={value.billingAddress ?? ""} rows={3} maxLength={300}
              autoComplete="billing street-address" onChange={update("billingAddress")}
              aria-invalid={Boolean(errors.billingAddress)}
              aria-describedby={errors.billingAddress ? "billing-address-error" : undefined} />
          </label>
          {errors.billingAddress && (
            <p id="billing-address-error" className="checkout-error" role="alert">{errors.billingAddress}</p>
          )}
        </>
      )}
    </div>
  );
}
