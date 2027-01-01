import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Heart } from "lucide-react";
import { requestWishlist, wishlistEnabled } from "./wishlistApi.js";
import "./wishlist.css";

export function useWishlist(user, signIn, expire) {
  const owner = wishlistEnabled && user?.role === "customer" ? user.id : null;
  const [snapshot, setSnapshot] = useState(null);
  const [pageOwner, setPageOwner] = useState(null);
  const pending = useRef(null);

  // Each response replaces the complete list. Serialize writes and discard old sessions.
  async function sync(change) {
    if (owner == null || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSnapshot((previous) => ({
      owner, busy: true, data: previous?.owner === owner ? previous.data : null
    }));
    try {
      const data = await requestWishlist(owner, controller.signal, change);
      if (!controller.signal.aborted) setSnapshot({ owner, data });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401 || error.status === 403) {
        setSnapshot({ owner, denied: true });
        setPageOwner(null);
        expire();
      } else {
        setSnapshot({ owner, error: change
          ? "Could not confirm the change. Reload your wishlist before trying again."
          : "Could not load your wishlist." });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  useEffect(() => {
    setPageOwner(null);
    setSnapshot(null);
    if (owner != null) sync();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner]);

  if (!wishlistEnabled || (user && owner == null)) return null;
  if (!user) return { signIn };
  const state = snapshot?.owner === owner ? snapshot : {};
  if (state.denied) return null;
  return {
    ...state, open: pageOwner === owner,
    show: () => { setPageOwner(owner); sync(); },
    close: () => setPageOwner(null),
    reload: () => sync(),
    toggle: (id, saved) => sync({ id, saved })
  };
}

export function WishlistHeart({ product, wishlist }) {
  if (!wishlist) return null;
  const guest = Boolean(wishlist.signIn);
  const saved = wishlist.data?.products.some((item) => item.id === product.id);
  const label = guest ? `Sign in to save ${product.name} to your wishlist`
    : saved ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`;
  return (
    <button type="button" className="wishlist-heart" aria-label={label} title={label}
      aria-pressed={guest ? undefined : saved} disabled={!guest && (!wishlist.data || wishlist.busy)}
      onClick={guest ? wishlist.signIn : () => wishlist.toggle(product.id, saved)}>
      <Heart size={19} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}

export function WishlistNotice({ wishlist }) {
  if (!wishlist || wishlist.signIn) return null;
  if (wishlist.error) return (
    <div className="wishlist-notice" role="alert">{wishlist.error}
      <button type="button" className="outline-button" onClick={wishlist.reload}>Reload wishlist</button>
    </div>
  );
  if (wishlist.busy) return <p role="status">{wishlist.data ? "Updating wishlist…" : "Loading wishlist…"}</p>;
  return null;
}

export function WishlistPage({ wishlist, children }) {
  const heading = useRef(null);
  useEffect(() => { heading.current.focus(); }, []);
  const { data, busy, close, toggle } = wishlist;
  return (
    <main className="page-container wishlist-page">
      <button type="button" className="login-back" onClick={close}><ArrowLeft size={18} /> Back to shopping</button>
      <h1 tabIndex={-1} ref={heading}>My wishlist</h1>
      <WishlistNotice wishlist={wishlist} />
      {data && !data.products.length && !data.unavailableIds.length && !busy && (
        <div className="empty-results">
          <Heart size={36} aria-hidden="true" />
          <h2>Your wishlist is empty</h2>
          <p>Use the heart on a product to keep it here for later.</p>
          <button className="primary-button" onClick={close}>Browse products</button>
        </div>
      )}
      {data?.products.length > 0 && <div className="product-grid">{children}</div>}
      {data?.unavailableIds.map((id) => (
        <div className="wishlist-notice" key={id}>
          Product {id} is no longer available.
          <button className="outline-button" disabled={busy} onClick={() => toggle(id, true)}
            aria-label={`Remove ${id} from wishlist`}>Remove</button>
        </div>
      ))}
    </main>
  );
}
