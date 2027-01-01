// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWishlist, WishlistHeart, WishlistPage, WishlistNotice } from "./Wishlist.jsx";

vi.mock("./wishlistApi.js", async (original) => ({ ...await original(), wishlistEnabled: true }));

const customer = { id: 12, role: "customer" };
const product = { id: "p-1", name: "Radio", stock: 0 };
const snapshot = (products = [], userId = 12, unavailableIds = []) => Response.json({ userId, products, unavailableIds });
let root, host, api, signIn, expire;
function Harness({ user }) {
  const wishlist = useWishlist(user, signIn, expire);
  if (!wishlist) return null;
  if (wishlist.open) return <WishlistPage wishlist={wishlist}>
    {wishlist.data?.products.map((item) => <WishlistHeart key={item.id} product={item} wishlist={wishlist} />)}
  </WishlistPage>;
  return <>
    {wishlist.show && <button onClick={wishlist.show}>Wishlist</button>}
    <WishlistNotice wishlist={wishlist} />
    <WishlistHeart product={product} wishlist={wishlist} />
    <WishlistHeart product={product} wishlist={wishlist} />
  </>;
}
const render = (user) => act(async () => root.render(<Harness user={user} />));
const hearts = () => [...host.querySelectorAll(".wishlist-heart")];
const click = (label) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === label).click());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api = vi.fn();
  vi.stubGlobal("fetch", api);
  signIn = vi.fn();
  expire = vi.fn();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("offers sign-in to guests and hides all management from staff", async () => {
  await render(null);
  await act(async () => hearts()[0].click());
  expect(signIn).toHaveBeenCalledOnce();
  for (const role of ["product_manager", "sales_manager", "support_agent"]) {
    await render({ id: 2, role });
    expect(host.childElementCount).toBe(0);
  }
  expect(api).not.toHaveBeenCalled();
});

it("synchronizes zero-stock hearts only after confirmation and serializes writes", async () => {
  const load = Promise.withResolvers();
  const save = Promise.withResolvers();
  api.mockReturnValueOnce(load.promise).mockReturnValueOnce(save.promise).mockResolvedValueOnce(snapshot());
  await render(customer);
  expect(host.textContent).toContain("Loading wishlist");
  expect(hearts()[0].disabled).toBe(true);
  await act(async () => load.resolve(snapshot()));
  expect(hearts()[0].getAttribute("aria-pressed")).toBe("false");
  await act(async () => { hearts()[0].click(); hearts()[1].click(); });
  expect(api).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenLastCalledWith("/api/wishlist/items/p-1", expect.objectContaining({ method: "PUT" }));
  expect(hearts()[1].getAttribute("aria-pressed")).toBe("false");
  await act(async () => save.resolve(snapshot([product])));
  expect(hearts().every((node) => node.getAttribute("aria-pressed") === "true")).toBe(true);
  await act(async () => hearts()[1].click());
  expect(api).toHaveBeenLastCalledWith("/api/wishlist/items/p-1", expect.objectContaining({ method: "DELETE" }));
  expect(hearts().every((node) => node.getAttribute("aria-pressed") === "false")).toBe(true);
});

it("allows removal of a retired item and returns to shopping from the empty state", async () => {
  api.mockImplementation(async () => snapshot([], 12, ["old"]));
  await render(customer);
  await click("Wishlist");
  expect(host.textContent).toContain("no longer available");
  api.mockResolvedValueOnce(snapshot());
  await click("Remove");
  expect(api.mock.calls.at(-1)[0]).toBe("/api/wishlist/items/old");
  expect(host.textContent).toContain("Your wishlist is empty");
  await click("Browse products");
  expect(hearts()).toHaveLength(2);
});

it("reloads authoritative data after failed reads and uncertain writes", async () => {
  api.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(snapshot())
    .mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(snapshot([product]));
  await render(customer);
  await click("Reload wishlist");
  await act(async () => hearts()[0].click());
  expect(host.textContent).toContain("Could not confirm");
  await click("Reload wishlist");
  expect(hearts()[0].getAttribute("aria-pressed")).toBe("true");
  expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET", "PUT", "GET"]);
});

it("aborts an old session's write and removes private state on switching and logout", async () => {
  const late = Promise.withResolvers();
  api.mockResolvedValueOnce(snapshot([product])).mockReturnValueOnce(late.promise).mockResolvedValueOnce(snapshot([], 13));
  await render(customer);
  await act(async () => hearts()[0].click());
  await render({ ...customer, id: 13 });
  expect(api.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => late.resolve(snapshot([product])));
  expect(hearts()[0].getAttribute("aria-pressed")).toBe("false");
  await render(null);
  expect(hearts()[0].getAttribute("aria-label")).toContain("Sign in");
  expect(hearts()[0].hasAttribute("aria-pressed")).toBe(false);
});

it.each([401, 403, 200])("clears access on denial or incorrect response ownership (%i)", async (status) => {
  api.mockResolvedValueOnce(snapshot([product])).mockResolvedValueOnce(
    status === 200 ? snapshot([product], 99) : Response.json({}, { status }));
  await render(customer);
  await click("Wishlist");
  expect(expire).toHaveBeenCalledOnce();
  expect(host.childElementCount).toBe(0);
});
