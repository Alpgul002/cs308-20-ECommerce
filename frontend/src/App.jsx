import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowRight, ArrowUpRight, CheckCircle2, ChevronRight,
  Minus, PackageCheck, Plus, Search, ShieldCheck, ShoppingBag,
  SlidersHorizontal, Sparkles, Trash2, Truck, UserRound, X
} from "lucide-react";
import { DEFAULT_FILTERS, productQuery, useRemote, useStoreLocation } from "./storefront.js";
import ProductArt from "./ProductArt.jsx";
import ConnectedProductPage from "./ConnectedProductPage.jsx";
import Scrum12Scope from "./Scrum12Scope.jsx";
import LoginPage from "./LoginPage.jsx";
import RegistrationPage from "./RegistrationPage.jsx";
import CommentModerationPage from "./CommentModerationPage.jsx";
import DeliveryManagementPage from "./DeliveryManagementPage.jsx";
import InventoryPage from "./InventoryPage.jsx";
import ProfilePage from "./ProfilePage.jsx";
import CheckoutPage from "./CheckoutPage.jsx";
import OrderConfirmationPage, { confirmationDetails } from "./OrderConfirmationPage.jsx";
import PaymentPage from "./PaymentPage.jsx";
import { pendingAttempt, finishAttempt } from "./checkoutAttempt.js";
import { readCheckoutDraft, storeCheckoutDraft } from "./checkoutDraft.js";
import { fetchJson, sendJson } from "./api.js";
import {
  STORAGE_KEY, addItem, countItems, formatPrice, normalizeCart, subtotalCents
} from "./cart.js";

// Only entries with a screen can be opened, including after reauthentication.
const workspaces = new Map([
  ["product_manager", {
    title: "Product manager",
    entries: [
      { id: "deliveries", label: "Manage deliveries", Screen: DeliveryManagementPage },
      { id: "comments", label: "Moderate comments", Screen: CommentModerationPage },
      { id: "inventory", label: "Inventory", Screen: InventoryPage }
    ]
  }],
  ["sales_manager", { title: "Sales manager", entries: [{ id: "sales", label: "Sales dashboard" }] }],
  ["support_agent", { title: "Support agent", entries: [{ id: "support", label: "Support dashboard" }] }]
]);

function workspaceScreen(role, page) {
  return workspaces.get(role)?.entries.find(({ id }) => id === page)?.Screen;
}

function RoleNavigation({ role, onOpen, onOrders }) {
  const workspace = workspaces.get(role);
  if (!workspace && role !== "customer") return null;
  return (
    <nav className="page-container role-nav" aria-label={workspace?.title ?? "Customer"}>
      {workspace ? (
        <>
          <strong>{workspace.title}</strong>
          {workspace.entries.map(({ id, label, Screen }) => Screen
            ? <button key={id} type="button" className="login-trigger" onClick={() => onOpen(id)}>{label}</button>
            : <span key={id} className="role-planned">{label} · Coming soon</span>
          )}
        </>
      ) : (
        <button type="button" className="login-trigger" onClick={onOrders}>My orders</button>
      )}
    </nav>
  );
}

function legacyCart() {
  try {
    return normalizeCart(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
}

async function loadInitialAccount() {
  const { user } = await fetchJson("/api/auth/me").catch((error) => {
    if (error.status !== 401) throw error;
    return { user: null };
  });
  const items = legacyCart().slice(0, 40);
  if (!items.length) return { user, ...await fetchJson("/api/cart") };
  const imported = await sendJson("/api/cart/import", "POST", { items });
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* Storage may be blocked. */ }
  return { user, ...imported };
}

const CART_ADJUSTMENT_REASONS = {
  removed: "Product no longer sold",
  stock: "Stock changed",
  item_limit: "Limit of 20 per product",
  bag_limit: "Limit of 40 different products"
};

function CartMergeNotice({ adjustments, onDismiss }) {
  if (adjustments.length === 0) return null;
  return (
    <div className="page-container">
      <div className="shop-panel">
        <div role="status">
          <h2>Your bag changed when you signed in</h2>
          <ul>
            {adjustments.map(({ productId, name, requestedQuantity, quantity, reason }) => (
              <li key={productId}>
                <strong>{name}</strong> · {quantity === 0
                  ? `Removed (${requestedQuantity})`
                  : `Reduced from ${requestedQuantity} to ${quantity}`}
                {" · "}{CART_ADJUSTMENT_REASONS[reason]}
              </li>
            ))}
          </ul>
        </div>
        <button className="text-action" type="button" onClick={onDismiss}>Dismiss bag changes</button>
      </div>
    </div>
  );
}

function SectionTitle({ eyebrow, title, children }) {
  return (
    <div className="section-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
      </div>
      {children}
    </div>
  );
}

function ProductCard({ product, onAdd, onDetails, cartBusy }) {
  const soldOut = product.stock === 0;
  return (
    <article className="product-card">
      <button className="product-image-button" onClick={() => onDetails(product)}
        aria-label={`View ${product.name} details`}>
        <ProductArt product={product} />
        <span className={`stock-tag ${soldOut ? "stock-tag--out" : ""}`}>
          {soldOut ? "Sold out" : product.stock === 1 ? "Last 1 unit" : `${product.stock} in stock`}
        </span>
      </button>
      <div className="product-card-body">
        <p className="product-category">{product.brand} · {product.categoryName}</p>
        <button className="product-name" onClick={() => onDetails(product)}>{product.name}</button>
        <p className="product-description">{product.description}</p>
        <div className="product-footer">
          <span className="price">{formatPrice(product.priceCents)}</span>
          <button className="add-button" onClick={() => onAdd(product)} disabled={soldOut || cartBusy}
            aria-label={soldOut ? `${product.name} is out of stock` : `Add ${product.name} to cart`}>
            {soldOut ? "Unavailable" : <><Plus size={17} /> Add</>}
          </button>
        </div>
      </div>
    </article>
  );
}

function CartDrawer({
  cart, productsById, cartBusy, cartNotice,
  onClose, onCheckout, onStep, onRemove, onDetails
}) {
  return (
    <div className="overlay drawer-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title">
        <div className="drawer-header">
          <div>
            <p className="eyebrow">Your collection</p>
            <h2 id="cart-title">Shopping bag <span>({countItems(cart)})</span></h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close shopping bag"><X size={22} /></button>
        </div>
        {cartNotice}
        {cart.length === 0 ? (
          <div className="empty-bag">
            <ShoppingBag size={44} strokeWidth={1.2} />
            <h3>Your bag is empty</h3>
            <p>Discover something worth keeping.</p>
            <button className="primary-button" onClick={onClose}>Explore products <ArrowRight size={17} /></button>
          </div>
        ) : (
          <>
            <div className="bag-items">
              {cart.map((item) => {
                const product = productsById[item.productId];
                if (!product) return (
                  <div className="bag-item" key={item.productId}>
                    <p>This product is no longer in the catalog.</p>
                    <button className="text-action" disabled={cartBusy} onClick={() => onRemove(item.productId)}>Remove</button>
                  </div>
                );
                return (
                  <div className="bag-item" key={item.productId}>
                    <button
                      type="button"
                      className="bag-product-image"
                      onClick={() => onDetails(product)}
                      aria-label={`View ${product.name} details`}
                    >
                      <ProductArt product={product} variant="mini" />
                    </button>
                    <div className="bag-item-info">
                    <button
                      type="button"
                      className="product-name"
                      onClick={() => onDetails(product)}
                    >
                      {product.name}
                    </button>
                      <span>{formatPrice(product.priceCents)}</span>
                      {product.stock < item.quantity && <small className="warning-text">Only {product.stock} available</small>}
                      <div className="quantity-control">
                        <button disabled={cartBusy} onClick={() => onStep(item.productId, -1)}
                          aria-label={`Decrease ${product.name} quantity`}><Minus size={14} /></button>
                        <span>{item.quantity}</span>
                        <button onClick={() => onStep(item.productId, 1)}
                          disabled={cartBusy || item.quantity >= Math.min(20, product.stock)}
                          aria-label={`Increase ${product.name} quantity`}><Plus size={14} /></button>
                      </div>
                    </div>
                    <button className="icon-button remove-button" disabled={cartBusy} onClick={() => onRemove(item.productId)}
                      aria-label={`Remove ${product.name}`}><Trash2 size={17} /></button>
                  </div>
                );
              })}
            </div>
            <div className="bag-bottom">
              <div className="subtotal-line"><span>Subtotal</span><strong>{formatPrice(subtotalCents(cart, productsById))}</strong></div>
              <p className="bag-note">Review your delivery details before payment.</p>
              <button className="primary-button wide" onClick={onCheckout} disabled={cartBusy}>
                Checkout <ArrowRight size={18} />
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function RouteNotice({ children, error = false }) {
  return (
    <main className="checkout-page">
      <div className="page-container checkout-shell">
        <div className={error ? "checkout-state checkout-state--error" : "checkout-state"}
          role={error ? "alert" : "status"}>
          {children}
        </div>
      </div>
    </main>
  );
}

export default function App() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const { path, filters, setFilters, productId, openProduct, navigate } = useStoreLocation();
  const details = path === "/" ? productId : null;
  const checkoutOpen = path === "/checkout";
  const paymentOpen = path === "/checkout/payment";
  const ordersOpen = path === "/orders";
  const orderId = path.match(/^\/orders\/([1-9]\d{0,9})$/)?.[1];
  const managerPage = path.startsWith("/manager/") ? path.slice("/manager/".length) : null;
  const customerRoute = checkoutOpen || paymentOpen || ordersOpen || Boolean(orderId);
  const protectedRoute = customerRoute || Boolean(managerPage);
  const { search, category, sort, minPrice, maxPrice, inStock } = filters;
  const setSearch = (value) => setFilters({ search: value });
  const setCategory = (value) => setFilters({ category: value });
  const setSort = (value) => setFilters({ sort: value });
  const setDetails = (product) => openProduct(product?.id ?? null);
  const catalogResult = useRemote(details ? null : `/api/products?${productQuery(filters)}`, retry, 250);
  const visibleProducts = catalogResult.data?.products ?? [];
  const totalProducts = categories.reduce((sum, group) => sum + group.productCount, 0);
  const catalogLoading = loading || catalogResult.loading;
  const catalogError = loadError || catalogResult.error?.message;
  const rememberProduct = useCallback((product) => setProducts((current) =>
    [...current.filter((item) => item.id !== product.id), product]), []);
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [authScreen, setAuthScreen] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [checkoutDraft, setCheckoutDraft] = useState(null);
  const [user, setUser] = useState(null);
  const [accountReady, setAccountReady] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [orderRetry, setOrderRetry] = useState(0);
  const orderResult = useRemote(user?.role === "customer" && orderId && !authScreen
    ? `/api/orders/${orderId}` : null, `${user?.id}:${orderRetry}`);
  const deliveryDraft = user?.role === "customer" && (checkoutOpen || paymentOpen)
    ? checkoutDraft ?? readCheckoutDraft(user.id) : null;
  const [cartAdjustments, setCartAdjustments] = useState([]);
  const [toast, setToast] = useState("");
  const cartStartup = useRef(null);
  // True while a bag request is running, starting with the first load.
  const cartRequest = useRef(true);
  const cartRevision = useRef(0);
  const resumeCheckout = useRef(false);
  const [cartBusy, setCartBusy] = useState(true);

  const updateBagFromQuote = useCallback(({ items }) => {
    const lines = new Map(items.map((line) => [line.productId, line]));
    setProducts((current) => current.map((product) => {
      const line = lines.get(product.id);
      return line && line.unitPriceCents !== null
        ? { ...product, priceCents: line.unitPriceCents, stock: line.stock }
        : product;
    }));
  }, []);

  useEffect(() => {
    if (details) return;
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([fetchJson("/api/products", { signal: controller.signal }), fetchJson("/api/categories", { signal: controller.signal })])
      .then(([catalog, groups]) => {
        if (!active) return;
        setProducts(catalog.products);
        setCategories(groups.categories);
        setLoadError("");
      })
      .catch(() => { if (active) setLoadError("The catalog could not be loaded. Make sure the API is running."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [retry, details]);

  useEffect(() => {
    let active = true;
    cartStartup.current ??= loadInitialAccount();
    cartStartup.current.then(({ user, items }) => {
      if (!active) return;
      setUser(user);
      setCart(items);
    }).catch((error) => {
      if (!active) return;
      setAccountError(true);
      setToast(error.message);
    }).finally(() => {
      if (!active) return;
      setAccountReady(true);
      cartRequest.current = false;
      setCartBusy(false);
    });
    return () => { active = false; };
  // Catalog retry must not replay the startup snapshot over a later login/cart.
  }, []);

  // Another tab can sign out or change accounts while a staff screen is open.
  useEffect(() => {
    if (!user || authScreen) return;
    let active = true;
    async function checkSession() {
      try {
        const { user: current } = await fetchJson("/api/auth/me");
        if (!active || (current.id === user.id && current.role === user.role)) return;
        if (protectedRoute) navigate("/", { replace: true });
        setProfileOpen(false);
        storeCheckoutDraft(user.id, null);
        setCheckoutDraft(null);
        setCartAdjustments([]);
        setUser(current);
        refreshCart();
      } catch (error) {
        if (active && error.status === 401) recoverSession();
      }
    }
    window.addEventListener("focus", checkSession);
    return () => {
      active = false;
      window.removeEventListener("focus", checkSession);
    };
  }, [user, authScreen, protectedRoute, paymentOpen, navigate]);

  // Another tab can change the same bag, so read it again when the customer returns to this one.
  useEffect(() => {
    const onVisible = () => { if (!document.hidden) syncCart(); };
    window.addEventListener("focus", syncCart);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", syncCart);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // A refresh or an expired session may hide a reply after the bank already approved.
  // Recover only this customer's attempt. A missing result still reuses the original key.
  useEffect(() => {
    const userId = user?.role === "customer" ? user.id : null;
    const key = userId && pendingAttempt(userId);
    if (!key) return;
    const controller = new AbortController();
    fetchJson(`/api/checkout/attempts/${encodeURIComponent(key)}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted || pendingAttempt(userId) !== key) return;
        finishAttempt(userId, key);
        if (result.outcome === "approved") {
          storeCheckoutDraft(userId, null);
          setCheckoutDraft(null);
          navigate(`/orders/${result.order.id}`, { replace: true });
          setCartOpen(false);
          setRetry((revision) => revision + 1);
          refreshCart();
        } else {
          setToast(`Previous payment declined: ${result.reason}.`);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted && error.status !== 404) {
          setToast("Could not check the last payment. Check My orders or retry with the same account.");
        }
      });
    return () => controller.abort();
  }, [user?.id, user?.role, navigate]);

  useEffect(() => {
    if (paymentOpen && user?.role === "customer" && !deliveryDraft) {
      navigate("/checkout", { replace: true });
    }
  }, [paymentOpen, user?.role, deliveryDraft, navigate]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!cartOpen && !details) return;
    const onEscape = (event) => {
      if (event.key === "Escape") { setCartOpen(false); setDetails(null); }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [cartOpen, details]);

  const productsById = useMemo(() => Object.fromEntries(products.map((product) => [product.id, product])), [products]);

  function resetFilters() {
    setFilters(DEFAULT_FILTERS);
  }

  // change is 1 or -1; null removes the whole line. The server applies the step to the bag it
  // holds, so a tab that still shows an older quantity cannot overwrite a newer one.
  async function saveCartLine(id, change, message) {
    if (cartBusy || cartRequest.current) return;
    cartRequest.current = true;
    cartRevision.current += 1;
    setCartBusy(true);
    const url = `/api/cart/items/${id}`;
    let refused = false;
    try {
      const { items } = change
        ? await sendJson(url, "PATCH", { change })
        : await fetchJson(url, { method: "DELETE" });
      setCart(items);
      if (message) setToast(message);
    } catch (error) {
      refused = true;
      setToast(error.message);
    } finally {
      cartRequest.current = false;
      setCartBusy(false);
    }
    // The bag on screen may be the reason for the refusal.
    if (refused) syncCart();
  }

  // Quietly reads the stored bag. A snapshot that a newer change overtook is dropped.
  async function syncCart() {
    if (cartRequest.current) return;
    const revision = cartRevision.current;
    try {
      const { items } = await fetchJson("/api/cart");
      if (revision !== cartRevision.current) return;
      setCart((current) => JSON.stringify(current) === JSON.stringify(items) ? current : items);
    } catch {
      // Keep the bag on screen; the customer's next action reports a real problem.
    }
  }

  function handleAdd(product) {
    if (addItem(cart, product) === cart) {
      setToast(product.stock < 1 ? "This product is out of stock." : "You've reached the available quantity.");
      return;
    }
    saveCartLine(product.id, 1, `${product.name} added to your bag.`);
  }

  function handleRemove(id) {
    saveCartLine(id, null);
  }

  async function refreshCart() {
    cartRevision.current += 1;
    setCartBusy(true);
    setCart([]);
    try {
      const { items } = await fetchJson("/api/cart");
      setCart(items);
      return items;
    } catch (error) {
      setToast(error.message);
      return null;
    } finally {
      setCartBusy(false);
    }
  }

  async function handleLogout() {
    await fetchJson("/api/auth/logout", { method: "POST", credentials: "include" });
    storeCheckoutDraft(user.id, null);
    if (protectedRoute) navigate("/", { replace: true });
    setUser(null);
    setCartAdjustments([]);
    setCheckoutDraft(null);
    await refreshCart();
    setProfileOpen(false);
    setToast("You have signed out.");
  }

  function beginCheckout() {
    if (!cart.length || cartBusy) return;
    if (user && user.role !== "customer") {
      setToast("Sign in with a customer account to check out.");
      return;
    }

    setCartOpen(false);

    if (!user) {
      resumeCheckout.current = true;
      setAuthScreen("sign-in");
      return;
    }

    navigate("/checkout");
  }

  function cancelAuthentication() {
    if (resumeCheckout.current) setCartOpen(true);
    resumeCheckout.current = false;
    if (protectedRoute) navigate("/", { replace: true });
    if (profileOpen || ordersOpen || managerPage) {
      setProfileOpen(false);
      refreshCart();
    }
    setAuthScreen(null);
  }

  function recoverSession() {
    if (paymentOpen) navigate("/checkout", { replace: true });
    if (user) storeCheckoutDraft(user.id, null);
    setUser(null);
    setCartAdjustments([]);
    setCheckoutDraft(null);
    cartRevision.current += 1;
    setCart([]);
    setAuthScreen("sign-in");
  }

  async function finishAuthentication({ user: signedInUser, cartAdjustments = [] }, registration = false) {
    setCartAdjustments(cartAdjustments);
    setUser(signedInUser);
    setAccountError(false);
    if (registration) {
      setProfileOpen(false);
      setDetails(null);
      setCheckoutDraft(null);
    }
    const accountCart = await refreshCart();
    setAuthScreen(null);

    const shouldResume = resumeCheckout.current;
    resumeCheckout.current = false;
    if (!accountCart) {
      if (shouldResume) setCartOpen(true);
      return;
    }

    if (shouldResume && signedInUser.role === "customer") {
      navigate("/checkout");
    } else if (shouldResume) {
      setCartOpen(true);
      setToast("Sign in with a customer account to check out.");
    } else {
      setToast(registration ? `Welcome, ${signedInUser.name}.` : `Welcome back, ${signedInUser.name}.`);
    }
  }

  const cartMergeNotice = <CartMergeNotice adjustments={cartAdjustments}
    onDismiss={() => setCartAdjustments([])} />;
  const featured = products.find((product) => product.id === "p-101") || products[0];
  const WorkspaceScreen = workspaceScreen(user?.role, managerPage);
  if (protectedRoute && !accountReady) {
    return <RouteNotice>Checking your account…</RouteNotice>;
  }
  if (protectedRoute && accountError && !authScreen) {
    return (
      <RouteNotice error>
        <p>Your account could not be loaded.</p>
        <button type="button" className="outline-button" onClick={() => window.location.reload()}>Try again</button>
      </RouteNotice>
    );
  }
  if (authScreen === "register") {
    return (
      <RegistrationPage
        onBack={() => setAuthScreen("sign-in")}
        onCancel={cancelAuthentication}
        onSubmit={async (registration) => {
          const session = await sendJson("/api/auth/register", "POST", registration);
          await finishAuthentication(session, true);
        }}
      />
    );
  }
  if (authScreen === "sign-in" || (protectedRoute && !user)) {
    return (
      <LoginPage
        onBack={cancelAuthentication}
        onCreateAccount={() => setAuthScreen("register")}
        onSubmit={async ({ email, password }) => {
          const session = await sendJson("/api/auth/login", "POST", { email, password });
          await finishAuthentication(session);
        }}
      />
    );
  }
  if ((customerRoute && user.role !== "customer") || (managerPage && !WorkspaceScreen)) {
    return (
      <RouteNotice error>
        <p>This page is unavailable for your account.</p>
        <button type="button" className="outline-button" onClick={() => navigate("/", { replace: true })}>Back to store</button>
      </RouteNotice>
    );
  }
  if (orderId) {
    if (orderResult.loading) return <RouteNotice>Loading your order…</RouteNotice>;
    if (orderResult.error) {
      const status = orderResult.error.status;
      return (
        <RouteNotice error>
          <p>{status === 404 ? "Order not found." : "Your order could not be loaded."}</p>
          {status === 401 && <button type="button" className="outline-button" onClick={recoverSession}>Sign in again</button>}
          {status !== 401 && status !== 404 && (
            <button type="button" className="outline-button" onClick={() => setOrderRetry((count) => count + 1)}>Try again</button>
          )}
          <button type="button" className="outline-button" onClick={() => navigate("/orders")}>My orders</button>
        </RouteNotice>
      );
    }
    return (
      <OrderConfirmationPage key={orderId} order={confirmationDetails(orderResult.data.order)}
        onDone={() => navigate("/")}
        onMyOrders={() => navigate("/orders")}
        onSignIn={recoverSession}
      />
    );
  }
  if (paymentOpen) {
    if (!deliveryDraft) return <RouteNotice>Returning to delivery review…</RouteNotice>;
    return (
      <PaymentPage
        key={user.id}
        userId={user.id}
        draft={deliveryDraft}
        onBack={() => {
          setRetry((revision) => revision + 1);
          navigate("/checkout", { replace: true });
        }}
        onCancel={() => {
          storeCheckoutDraft(user.id, null);
          setCheckoutDraft(null);
          navigate("/", { replace: true });
          setCartOpen(true);
          refreshCart();
        }}
        onSignIn={recoverSession}
        onSuccess={(order) => {
          storeCheckoutDraft(user.id, null);
          setCheckoutDraft(null);
          navigate(`/orders/${order.id}`, { replace: true });
          setRetry((current) => current + 1);
          refreshCart();
        }}
      />
    );
  }
  if (checkoutOpen) {
    return (
      <CheckoutPage
        user={user}
        cart={cart}
        productsById={productsById}
        cartNotice={cartMergeNotice}
        onQuote={updateBagFromQuote}
        initialAddressId={deliveryDraft?.deliveryAddressId}
        initialInvoice={deliveryDraft?.invoice}
        onSignIn={recoverSession}
        onBack={(deliveryAddressId, invoice) => {
          storeCheckoutDraft(user.id, null);
          setCheckoutDraft({ deliveryAddressId, invoice });
          navigate("/", { replace: true });
          setCartOpen(true);
        }}
        onContinue={(draft) => {
          storeCheckoutDraft(user.id, draft);
          setCheckoutDraft(draft);
          navigate("/checkout/payment");
        }}
      />
    );
  }
  if (WorkspaceScreen) {
    return <WorkspaceScreen key={user.id} onBack={() => navigate("/")} onSignIn={recoverSession}
      onCatalogChange={() => setRetry((revision) => revision + 1)} />;
  }
  if ((profileOpen || ordersOpen) && user) {
    return (
      <ProfilePage
        key={user.id}
        user={user}
        onBack={() => {
          setProfileOpen(false);
          if (ordersOpen) navigate("/");
        }}
        onLogout={handleLogout}
        onSignIn={recoverSession}
        onOrders={() => navigate("/orders")}
        focusOrders={ordersOpen}
      />
    );
  }
  if (details) {
    return (
      <>
      {cartMergeNotice}
      <ConnectedProductPage
        key={details}
        productId={details}
        onLoaded={rememberProduct}
        user={user}
        cartBusy={cartBusy}
        onSignIn={() => setAuthScreen("sign-in")}
        onBack={() => setDetails(null)}
        onAdd={handleAdd}
      />
      {toast && <div className="toast" role="status">{toast}<button onClick={() => setToast("")} aria-label="Dismiss notification"><X size={16} /></button></div>}
      </>
    );
  }
  return (
    <>
      <div className="announcement"><Sparkles size={14} /> A better way to browse your next favorite gadget <ArrowUpRight size={14} /></div>
      <header className="site-header">
        <div className="page-container nav-content">
          <a className="brand" href="#top" aria-label="Orbit Store home">
            <span className="brand-symbol"><span /><span /><span /><span /></span>
            <span>orbit<span className="brand-period">.</span></span>
            <span className="brand-store">STORE</span>
          </a>
          <div className="header-actions">
            <span className="guest-label"><span className="online-dot" /> {user ? "Signed in" : "Guest browsing"}</span>
            <button
              type="button"
              className="login-trigger"
              onClick={() => user ? setProfileOpen(true) : setAuthScreen("sign-in")}
            >
              {user ? <><UserRound size={15} /> My profile</> : "Sign in"}
            </button>
            <button className="cart-trigger" onClick={() => setCartOpen(true)} aria-label={`Open bag with ${countItems(cart)} items`}>
              <ShoppingBag size={20} /> <span>Bag</span>
              <span className="cart-count">{countItems(cart)}</span>
            </button>
          </div>
        </div>
        <RoleNavigation role={user?.role} onOpen={(page) => navigate(`/manager/${page}`)}
          onOrders={() => navigate("/orders")} />
      </header>

      <main id="top">
        {!cartOpen && cartMergeNotice}
        <div className="page-container">
          <Scrum12Scope section="home" />
          <section className="hero" aria-labelledby="hero-title">
            <div className="hero-text">
              <span className="hero-kicker"><span /> THE EVERYDAY EDIT — 2026</span>
              <h1 id="hero-title">Tech that makes <em>every day</em> better.</h1>
              <p>Thoughtful picks for the things you do, the places you go, and everything in between.</p>
              <a className="hero-cta" href="#catalog">Explore collection <ArrowUpRight size={19} /></a>
              <div className="hero-indicator"><span className="hero-indicator-active" /><span /><span /> <small>01 — CURATED ESSENTIALS</small></div>
            </div>
            <div className="hero-visual">
              <div className="hero-ring" />
              {featured && <><ProductArt product={featured} variant="hero" />
              <button className="hero-product-label featured-link" onClick={() => setDetails(featured)} aria-label={`View featured ${featured.name}`}><span>FEATURED PICK</span><strong>{featured.name}</strong><small>{formatPrice(featured.priceCents)}</small></button></>}
              <span className="hero-side-text">DESIGNED FOR WHAT'S NEXT</span>
            </div>
          </section>

          <section className="value-strip" id="features" aria-label="Store benefits">
            <div><span className="value-icon"><PackageCheck size={22} /></span><span><strong>Curated collection</strong><small>The essentials, thoughtfully picked.</small></span></div>
            <div><span className="value-icon"><ShieldCheck size={22} /></span><span><strong>Transparent stock</strong><small>See what's available as you browse.</small></span></div>
            <div><span className="value-icon"><Truck size={22} /></span><span><strong>Built for real shopping</strong><small>Track your orders from payment to delivery.</small></span></div>
          </section>

          <section className="catalog-section" id="catalog" aria-labelledby="catalog-heading">
            <Scrum12Scope section="filters" />
            <SectionTitle eyebrow="FIND YOUR NEXT FAVORITE" title="Explore the collection">
              <div className="catalog-count"><span className="count-dot" /> {catalogLoading ? "Loading..." : `${visibleProducts.length} products`}</div>
            </SectionTitle>

            <div className="filter-toolbar">
              <div className="category-list" aria-label="Product categories">
                <button className={category === "all" ? "category-chip selected" : "category-chip"}
                  aria-pressed={category === "all"} onClick={() => setCategory("all")}>
                  All products <span>{totalProducts}</span>
                </button>
                {categories.map((group) => (
                  <button key={group.slug}
                    className={category === group.slug ? "category-chip selected" : "category-chip"}
                    aria-pressed={category === group.slug} onClick={() => setCategory(group.slug)}>
                    {group.name} <span>{group.productCount}</span>
                  </button>
                ))}
              </div>
              <div className="search-sort">
                <label className="search-field">
                  <Search size={18} />
                  <span className="sr-only">Search product name or description</span>
                  <input value={search} onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search products..." type="search" maxLength={100} />
                </label>
                <label className="sort-field"><SlidersHorizontal size={17} />
                  <span className="sr-only">Sort products</span>
                  <select value={sort} onChange={(event) => setSort(event.target.value)}>
                    <option value="popular">Most popular</option>
                    <option value="price-asc">Price: low to high</option>
                    <option value="price-desc">Price: high to low</option>
                    <option value="name">Name: A to Z</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="advanced-filters">
              <label>Min price ($)<input aria-label="Minimum price" type="number" min="0" max="9999999" step="0.01" placeholder="Any" value={minPrice} onChange={(event) => setFilters({ minPrice: event.target.value })} /></label>
              <span aria-hidden="true">—</span>
              <label>Max price ($)<input aria-label="Maximum price" type="number" min="0" max="9999999" step="0.01" placeholder="Any" value={maxPrice} onChange={(event) => setFilters({ maxPrice: event.target.value })} /></label>
              <label className="stock-filter"><input type="checkbox" checked={inStock} onChange={(event) => setFilters({ inStock: event.target.checked })} /> In stock only</label>
            </div>
            <div className="filter-summary" role="status">
              <span>{catalogLoading ? "Updating products..." : `${visibleProducts.length} of ${totalProducts} products`}
                {search.trim() && ` matching “${search.trim()}”`}</span>
              {(search || category !== "all" || sort !== "popular" || minPrice || maxPrice || inStock) &&
                <button className="text-action" onClick={resetFilters}>Reset filters</button>}
            </div>

            {catalogLoading ? (
              <div className="product-grid" aria-label="Loading products">
                {Array.from({ length: 6 }, (_, index) => <div className="skeleton-card" key={index}><div /><span /><span /></div>)}
              </div>
            ) : catalogError ? (
              <div className="empty-results" role="alert"><AlertTriangle size={34} /><h3>{catalogResult.error?.status === 400 ? "Check your filters" : "Connection unavailable"}</h3><p>{catalogError}</p><button className="outline-button" onClick={() => { setLoading(true); setRetry((n) => n + 1); }}>Try again</button></div>
            ) : visibleProducts.length ? (
              <div className="product-grid">
                {visibleProducts.map((product) =>
                  <ProductCard key={product.id} product={product} onDetails={setDetails} onAdd={handleAdd} cartBusy={cartBusy} />
                )}
              </div>
            ) : (
              <div className="empty-results">
                <Search size={32} /><h3>No matches this time</h3>
                <p>Try another search or browse our full collection.</p>
                <button className="outline-button" onClick={resetFilters}>Clear filters <ChevronRight size={16} /></button>
              </div>
            )}
          </section>

          <section className="bottom-banner">
            <div><span className="eyebrow">YOUR BAG, YOUR PACE</span><h2>Found something you love?</h2><p>Add products to your bag without an account. Your bag is saved for your next visit.</p></div>
            <button className="banner-button" onClick={() => setCartOpen(true)}>View your bag <ArrowRight size={19} /></button>
          </section>
        </div>
      </main>
      <footer className="site-footer">
        <div className="page-container footer-inner">
          <span className="footer-logo">orbit<span>.</span> <small>STORE</small></span>
          <span>CS308 Software Engineering · Course project prototype</span>
          <a href="#top">Back to top ↑</a>
        </div>
      </footer>
      {toast && <div className="toast" role="status"><CheckCircle2 size={18} />{toast}<button onClick={() => setToast("")} aria-label="Dismiss notification"><X size={16} /></button></div>}
      {cartOpen && <CartDrawer
      cart={cart}
      productsById={productsById}
      cartBusy={cartBusy}
      onClose={() => setCartOpen(false)}
      onCheckout={beginCheckout}
      cartNotice={cartMergeNotice}
      onStep={saveCartLine}
      onRemove={handleRemove}
      onDetails={(product) => {
        setCartOpen(false);
        setDetails(product);
      }}
/>}

    </>
  );
}
