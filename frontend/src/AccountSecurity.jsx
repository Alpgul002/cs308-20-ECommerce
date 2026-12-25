import { useState } from "react";
import { ArrowLeft, CheckCircle2, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { passwordProblem, PASSWORD_HINT } from "../../shared/password.mjs";
import { sendJson } from "./api.js";

const actions = {
  "forgot-password": {
    title: "Forgot your password?",
    intro: "Enter the email you use for Orbit. We’ll send you a link to choose a new password.",
    submit: "Send reset link",
    success: "If an account exists for this address, a reset link will arrive by email. It expires in 15 minutes."
  },
  "reset-password": {
    title: "Set a new password",
    intro: "This will sign you out on all devices.",
    submit: "Reset password",
    success: "Your password has been reset. Sign in with your new password."
  },
  "verify-email": {
    title: "Verify your email",
    intro: "Confirm this email address for the Orbit account that requested the link.",
    submit: "Verify email",
    success: "Email verified. You can return to the store."
  },
  "change-password": {
    title: "Change password",
    intro: "Enter your current password. After saving, sign in again on each device.",
    submit: "Save new password"
  }
};

export function readAccountLink() {
  const match = /^#(verify-email|reset-password)=(.*)$/.exec(window.location.hash);
  return match ? { action: match[1], token: match[2] } : null;
}

function PasswordInput({ label, name, current = false }) {
  return (
    <label>
      {label}
      <span className="login-input">
        <LockKeyhole size={17} aria-hidden="true" />
        <input name={name} type="password" autoComplete={current ? "current-password" : "new-password"}
          aria-describedby={name === "newPassword" ? "new-password-hint" : undefined} required />
      </span>
    </label>
  );
}

function SecurityForm({ action, token, email, onChanged, onBack }) {
  const copy = actions[action];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const change = action === "change-password";
  const reset = action === "reset-password";
  const forgot = action === "forgot-password";

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = token !== undefined ? { token } : {};
    if (forgot) body.email = fields.get("email").trim();
    if (change) body.currentPassword = fields.get("currentPassword");
    if (reset || change) {
      body.newPassword = fields.get("newPassword");
      const problem = passwordProblem(body.newPassword);
      if (problem) return setError(problem);
      if (body.newPassword !== fields.get("confirm")) return setError("The new passwords do not match.");
    }
    setBusy(true);
    setError("");
    try {
      await sendJson("/api/auth/" + action, "POST", body);
      form.reset();
      if (change) return onChanged();
      setDone(true);
    } catch (failure) {
      if (change && failure.status === 401) return onBack();
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (done) return (
    <div className="security-result" role="status">
      <CheckCircle2 aria-hidden="true" />
      <p>{copy.success}</p>
      <button type="button" className="primary-button wide" onClick={onBack}>
        {action === "verify-email" ? "Back to store" : "Back to sign in"}
      </button>
    </div>
  );
  return (
    <form className="login-form security-form" onSubmit={submit}>
      <p>{copy.intro}</p>
      {forgot && <label>Email address
        <span className="login-input"><Mail size={17} aria-hidden="true" />
          <input name="email" type="email" autoComplete="email" defaultValue={email} required maxLength={254} />
        </span>
      </label>}
      {change && <PasswordInput name="currentPassword" label="Current password" current />}
      {(change || reset) && <>
        <PasswordInput name="newPassword" label="New password" />
        <small id="new-password-hint" className="registration-hint">{PASSWORD_HINT}</small>
        <PasswordInput name="confirm" label="Confirm new password" />
      </>}
      {error && <div className="login-error" role="alert">{error}</div>}
      <button className="primary-button wide" type="submit" disabled={busy}>{busy ? "Please wait…" : copy.submit}</button>
    </form>
  );
}

export function AccountLinkPage({ action, token, email, onBack }) {
  return (
    <main className="login-page">
      <div className="page-container">
        <button className="login-back" type="button" onClick={onBack}>
          <ArrowLeft size={18} />{action === "verify-email" ? "Return to store" : "Return to sign in"}
        </button>
        <section className="login-card account-link-card">
          <div className="login-form-panel">
            <p className="eyebrow">ORBIT ACCOUNT</p>
            <h1>{actions[action].title}</h1>
            <SecurityForm action={action} token={token} email={email} onBack={onBack} />
          </div>
        </section>
      </div>
    </main>
  );
}

export function ProfileSecurity({ user, onSignIn, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function resend() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await sendJson("/api/auth/resend-verification", "POST", {});
      setMessage("Check your inbox. The verification link expires in 24 hours.");
    } catch (failure) {
      if (failure.status === 401) return onSignIn();
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profile-security" aria-label="Account security">
      <div className="verification-status">
        <ShieldCheck size={17} aria-hidden="true" />
        {user.emailVerified ? "Email verified" : "Email not verified"}
        {!user.emailVerified && <button type="button" disabled={busy} className="security-link" onClick={resend}>
          {busy ? "Sending…" : "Resend verification email"}
        </button>}
      </div>
      {!user.emailVerified && message && <p role="status">{message}</p>}
      {!user.emailVerified && error && <p className="login-error" role="alert">{error}</p>}
      <details>
        <summary>Change password</summary>
        <SecurityForm action="change-password" onChanged={onChanged} onBack={onSignIn} />
      </details>
    </section>
  );
}
