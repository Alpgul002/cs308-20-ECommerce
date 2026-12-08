import { MapPin, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addressErrors, normalizeAddress } from "../../shared/address.mjs";
import { fetchJson, sendJson } from "./api.js";
import AddressFields from "./AddressFields.jsx";
import { useRemote } from "./storefront.js";

export function useSavedAddresses(enabled = true) {
  const [revision, setRevision] = useState(0);
  const state = useRemote(enabled ? "/api/addresses" : null, revision);
  return { ...state, addresses: state.data?.addresses ?? [], reload: () => setRevision((n) => n + 1) };
}

export default function SavedAddresses({ book, userName, selectedId, onSelect, onChanging, onSignIn }) {
  const [editor, setEditor] = useState(null);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef(null);
  const pending = useRef(false);
  const addButton = useRef(null);
  const restoreFocus = useRef(null);

  useEffect(() => {
    if (editor) formRef.current?.elements.namedItem("fullName").focus();
    else if (restoreFocus.current) {
      const button = restoreFocus.current;
      restoreFocus.current = null;
      if (button.isConnected && !button.disabled) button.focus();
      else addButton.current?.focus();
    }
  }, [editor]);

  function openEditor(address, trigger) {
    restoreFocus.current = trigger;
    setFailure(null);
    setErrors({});
    setEditor(address);
    onChanging?.(true);
  }

  function closeEditor() {
    setFailure(null);
    setEditor(null);
    onChanging?.(false);
  }

  async function saveAddress(event) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const input = normalizeAddress(Object.fromEntries(new FormData(form)));
    const fields = addressErrors(input);
    setErrors(fields);
    setFailure(null);
    const firstError = Object.keys(fields)[0];
    if (firstError) {
      form.elements.namedItem(firstError).focus();
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const { address } = await (editor.id
        ? sendJson(`/api/addresses/${editor.id}`, "PUT", input)
        : sendJson("/api/addresses", "POST", input));
      closeEditor();
      book.reload();
      if (!editor.id) onSelect?.(address.id);
    } catch (error) {
      setFailure(error);
      setErrors(error.fields ?? {});
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function removeAddress(address) {
    if (pending.current || !window.confirm(`Remove the address “${address.title}”?`)) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    onChanging?.(true);
    try {
      await fetchJson(`/api/addresses/${address.id}`, { method: "DELETE" });
      book.reload();
    } catch (error) {
      setFailure(error);
    } finally {
      pending.current = false;
      setBusy(false);
      onChanging?.(false);
    }
  }

  const error = book.error ?? failure;
  return (
    <>
      <div className="checkout-card-title address-book-title">
        <MapPin size={20} aria-hidden="true" />
        <h2>Saved addresses</h2>
      </div>
      {book.loading && <p className="address-note" role="status">Loading addresses…</p>}
      {error && (
        <div className="checkout-error" role="alert">
          <p>{error.message}</p>
          {error.status === 401
            ? <button type="button" className="outline-button" onClick={onSignIn}>Sign in again</button>
            : book.error && <button type="button" className="outline-button" onClick={book.reload}>Try again</button>}
        </div>
      )}
      {!book.loading && !book.error && (
        <fieldset className="saved-address-list" disabled={busy || Boolean(editor)}>
          <legend className="sr-only">{onSelect ? "Select a delivery address" : "Your saved addresses"}</legend>
          {!book.addresses.length && <p className="address-note">You don’t have a saved address yet.</p>}
          {book.addresses.map((address) => (
            <article className={`saved-address${selectedId === address.id ? " saved-address--selected" : ""}`} key={address.id}>
              {onSelect ? (
                <label className="saved-address-choice">
                  <input type="radio" name="saved-delivery-address" checked={selectedId === address.id}
                    aria-label={`Deliver to ${address.title}`} onChange={() => onSelect(address.id)} />
                  <span><strong>{address.title}</strong><span>{address.deliveryAddress}</span></span>
                </label>
              ) : (
                <div className="saved-address-choice"><span><strong>{address.title}</strong><span>{address.deliveryAddress}</span></span></div>
              )}
              <div className="saved-address-actions">
                <button type="button" className="text-action" aria-label={`Edit ${address.title}`}
                  onClick={(event) => openEditor(address, event.currentTarget)}>Edit</button>
                <button type="button" className="text-action" aria-label={`Remove ${address.title}`}
                  onClick={() => removeAddress(address)}>Remove</button>
              </div>
            </article>
          ))}
        </fieldset>
      )}
      {!editor && !book.loading && !book.error && (
        <button type="button" className="outline-button address-add" ref={addButton} disabled={busy}
          onClick={(event) => openEditor({ fullName: userName }, event.currentTarget)}>
          <Plus size={16} aria-hidden="true" /> Add new address
        </button>
      )}
      {editor && (
        <form className="saved-address-form" ref={formRef} onSubmit={saveAddress} noValidate>
          <h3>{editor.id ? "Edit address" : "Add a delivery address"}</h3>
          <fieldset className="saved-address-list" disabled={busy}>
            <legend className="sr-only">Address details</legend>
            <AddressFields address={editor} errors={errors} />
            <div className="saved-address-actions">
              <button type="submit" className="primary-button">{busy ? "Saving…" : "Save address"}</button>
              <button type="button" className="outline-button" onClick={closeEditor}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
    </>
  );
}
