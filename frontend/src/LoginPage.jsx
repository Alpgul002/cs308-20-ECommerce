import { AccountLinkPage } from "./AccountSecurity.jsx";
import { useState } from "react";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  LockKeyhole,
  LogIn,
  Mail,
  ShieldCheck
} from "lucide-react";

export default function LoginPage({ onBack, onSubmit, onCreateAccount, passwordChanged }) {
  const [forgot, setForgot] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;

    const nextErrors = {};
    const cleanEmail = email.trim();

    if (!cleanEmail) {
      nextErrors.email = "Email is required.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      nextErrors.email = "Enter a valid email address.";
    }

    if (!password) {
      nextErrors.password = "Password is required.";
    } else if (password.length < 8) {
      nextErrors.password = "Password must contain at least 8 characters.";
    }

    setErrors(nextErrors);

    if (Object.keys(nextErrors).length === 0) {
      setSubmitting(true);
      setServerError("");
      try {
        await onSubmit({ email: cleanEmail, password });
      } catch (error) {
        setServerError(error.message || "Unable to sign in. Please try again.");
      } finally {
        setSubmitting(false);
      }
    }
  }

  if (forgot) return <AccountLinkPage action="forgot-password" email={email} onBack={() => setForgot(false)} />;

  return (
    <main className="login-page">
      <div className="page-container">
        <button type="button" className="login-back" onClick={onBack} disabled={submitting}>
          <ArrowLeft size={18} />
          Back to store
        </button>

        <section className="login-card">
          <div className="login-intro">
            <div className="login-brand">orbit<span>.</span></div>
            <p className="eyebrow">WELCOME BACK</p>
            <h1>Continue your Orbit journey.</h1>
            <p>
              Sign in to access your Orbit account. If you have a guest bag, we’ll combine it
              with your account bag and show you any changes.
            </p>

            <div className="login-security">
              <ShieldCheck size={20} />
              <span>
                <strong>Secure sign-in</strong>
                Your password is never stored in the browser.
              </span>
            </div>
          </div>

          <div className="login-form-panel">
            <p className="eyebrow">ACCOUNT SIGN-IN</p>
            <h2>Sign in to your account</h2>

            {passwordChanged && <p className="security-notice" role="status">Password changed. Sign in again with your new password.</p>}
            <form className="login-form" onSubmit={handleSubmit} noValidate>
              <label>
                Email address
                <span className="login-input">
                  <Mail size={18} />
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => { setEmail(event.target.value); setServerError(""); }}
                    placeholder="name@example.com"
                    autoComplete="email"
                    aria-invalid={Boolean(errors.email)}
                  />
                </span>
                {errors.email && (
                  <small className="login-error" role="alert">
                    {errors.email}
                  </small>
                )}
              </label>

              <label>
                Password
                <span className="login-input">
                  <LockKeyhole size={18} />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => { setPassword(event.target.value); setServerError(""); }}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    aria-invalid={Boolean(errors.password)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword
                      ? <EyeOff size={18} />
                      : <Eye size={18} />}
                  </button>
                </span>
                {errors.password && (
                  <small className="login-error" role="alert">
                    {errors.password}
                  </small>
                )}
              </label>

              <button type="button" className="security-link forgot-link" disabled={submitting}
                onClick={() => { setPassword(""); setServerError(""); setErrors({}); setForgot(true); }}>
                Forgot password?
              </button>
              {serverError && <p className="login-error" role="alert">{serverError}</p>}
              <button type="submit" className="primary-button wide" disabled={submitting}>
                <LogIn size={18} />
                {submitting ? "Signing in..." : "Sign in"}
              </button>
            </form>
            <div className="login-register">
              <span>New to Orbit?</span>
              <button type="button" className="outline-button" onClick={onCreateAccount} disabled={submitting}>
                Create account
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
