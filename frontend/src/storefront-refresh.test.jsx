// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useRemote } from "./storefront.js";
import { fetchJson } from "./api.js";

vi.mock("./api.js", () => ({ fetchJson: vi.fn() }));

it("discards an older response for the same catalog URL after a purchase refresh", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const requests = [];
  fetchJson.mockImplementation(() => new Promise((resolve) => requests.push(resolve)));
  let result;
  function Catalog({ revision }) {
    result = useRemote("/api/products?category=audio", revision);
    return null;
  }
  try {
    for (const revision of [0, 1]) {
      await act(async () => root.render(<Catalog revision={revision} />));
      await act(async () => vi.runAllTimersAsync());
    }
    await act(async () => requests[1]({ stock: 0 }));
    await act(async () => requests[0]({ stock: 1 }));
    expect(result.data.stock).toBe(0);
    expect(fetchJson.mock.calls[0][1].signal.aborted).toBe(true);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
