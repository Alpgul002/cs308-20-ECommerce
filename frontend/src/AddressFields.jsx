import { useId } from "react";
import { ADDRESS_FIELDS } from "../../shared/address.mjs";

export default function AddressFields({ address, errors, useAccountName = false }) {
  const prefix = useId();
  return (
    <div className="address-fields">
      {ADDRESS_FIELDS.filter(({ name }) => !useAccountName || name !== "fullName")
        .map(({ name, label, minLength, maxLength, autoComplete, type, multiline }) => {
          const id = `${prefix}-${name}`;
          const Input = multiline ? "textarea" : "input";
          return (
            <div key={name} className={multiline ? "address-fields-wide" : undefined}>
              <label className="checkout-field" htmlFor={id}>
                {label}
                <Input id={id} name={name} type={type} autoComplete={autoComplete}
                  minLength={minLength} maxLength={maxLength} rows={multiline ? 3 : undefined}
                  defaultValue={address?.[name] ?? ""}
                  placeholder={name === "title" ? "Home, work, or another label" : undefined}
                  aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? `${id}-error` : undefined}
                  required />
              </label>
              {errors[name] && <p id={`${id}-error`} className="address-field-error" role="alert">{errors[name]}</p>}
            </div>
          );
        })}
    </div>
  );
}
