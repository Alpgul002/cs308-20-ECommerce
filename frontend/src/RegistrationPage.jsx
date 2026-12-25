import { PASSWORD_HINT } from "../../shared/password.mjs";
import { ArrowLeft, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import AddressFields from "./AddressFields.jsx";
import { readRegistration, validateRegistration } from "./registration.js";

function RegistrationField({ name, label, error, hint, ...props }) {
  const fieldId = `register-${name}`;
  const description = [hint && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(" ");
  return (
    <div>
      <label htmlFor={fieldId}>{label}</label>
      <span className="login-input">
        <input {...props} id={fieldId} name={name} required aria-invalid={Boolean(error)}
          aria-describedby={description || undefined} />
      </span>
      {hint && <small className="registration-hint" id={`${fieldId}-hint`}>{hint}</small>}
      {error && <small className="login-error" id={`${fieldId}-error`} role="alert">{error}</small>}
    </div>
  );
}

export default function RegistrationPage({ onBack, onCancel, onSubmit }) {
  const heading = useRef(null);
  const pending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState({});
  const [requestError, setRequestError] = useState("");

  useEffect(() => { heading.current.focus(); }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (pending.current) return;

    const form = event.currentTarget;
    const registration = readRegistration(form);
    const validation = validateRegistration(registration);
    setErrors(validation);
    setRequestError("");
    const [firstInvalid] = Object.keys(validation);
    if (firstInvalid) {
      form.elements.namedItem(firstInvalid).focus();
      return;
    }

    pending.current = true;
    setSubmitting(true);
    form.elements.namedItem("password").value = "";
    try {
      const request = onSubmit(registration);
      registration.password = "";
      await request;
    } catch (error) {
      if (error.status === 409) {
        setErrors({ email: error.fields?.email || "An account with this email already exists." });
      } else if (error.status === 400 && error.fields) {
        setErrors(error.fields);
        setRequestError("Please check the highlighted fields.");
      } else {
        setRequestError(error.status === 429 ? error.message : "We couldn’t create your account. Please try again.");
      }
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <div className="page-container">
        <button type="button" className="login-back" onClick={onBack} disabled={submitting}>
          <ArrowLeft size={18} aria-hidden="true" /> Back to sign in
        </button>
        <section className="login-card registration-card" aria-labelledby="registration-title">
          <div className="login-intro">
            <div className="login-brand">orbit<span>.</span></div>
            <h2>Welcome to Orbit.</h2>
            <p>Create an account to check out and see your orders.</p>
          </div>
          <div className="login-form-panel">
            <h1 id="registration-title" ref={heading} tabIndex={-1}>Create your account</h1>
            <form className="login-form" method="post" noValidate onSubmit={handleSubmit}>
              <fieldset className="registration-fields" disabled={submitting}>
                <legend className="sr-only">Customer details</legend>
                <RegistrationField name="name" label="Full name" autoComplete="name" maxLength={100} error={errors.name} />
                <RegistrationField name="email" label="Email address" type="email" autoComplete="email"
                  maxLength={254} error={errors.email} />
                <RegistrationField name="password" label="Password" type="password" autoComplete="new-password"
                  hint={PASSWORD_HINT} error={errors.password} />
                <RegistrationField name="taxId" label="Tax ID" inputMode="numeric" autoComplete="off"
                  maxLength={11} hint="Enter 10 or 11 digits." error={errors.taxId} />
              </fieldset>
              <fieldset className="address-registration" disabled={submitting}>
                <legend>Delivery address</legend>
                <AddressFields address={{ title: "Home" }} errors={errors} useAccountName />
              </fieldset>
              {requestError && <p className="login-error" role="alert">{requestError}</p>}
              <div className="registration-actions">
                <button type="submit" className="primary-button wide" disabled={submitting}>
                  <UserRoundPlus size={18} aria-hidden="true" />
                  {submitting ? "Creating account…" : "Create account"}
                </button>
                <button type="button" className="outline-button wide" onClick={onCancel} disabled={submitting}>Cancel</button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}
