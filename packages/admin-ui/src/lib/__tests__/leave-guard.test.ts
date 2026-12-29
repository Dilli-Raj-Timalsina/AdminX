import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { aroundNav, guardPage } from "@/lib/leave-guard";

/** jsdom has no Navigation API: this one is at `entry`, and going elsewhere is up to the test. */
let entry: number;
const goTo = (index: number) => {
  entry = index;
  window.dispatchEvent(new PopStateEvent("popstate"));
};
const router = vi.fn();
let release = () => {};

beforeEach(() => {
  entry = 3;
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: {
      get currentEntry() {
        return { index: entry };
      },
    },
  });
  vi.spyOn(history, "go").mockImplementation((distance = 0) => goTo(entry + distance));
  // The router listens after the guard does, as in the panel.
  window.addEventListener("popstate", router);
  router.mockReset();
});

afterEach(() => {
  release();
  window.removeEventListener("popstate", router);
  Reflect.deleteProperty(window, "navigation");
});

describe("the Back and Forward buttons", () => {
  it.each([
    ["one page back", 2],
    ["several pages back", 0],
    ["forward", 4],
  ])("ask before they go %s, and go there afterwards", (_name, target) => {
    const ask = vi.fn();
    release = guardPage(ask);
    goTo(target);
    expect(entry).toBe(3);
    expect(router).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);

    release();
    ask.mock.calls[0][0]();
    expect(entry).toBe(target);
    expect(router).toHaveBeenCalledTimes(1);
  });

  it("reach the router when nothing is guarded, or the browser can't say where it is", () => {
    goTo(2);
    expect(router).toHaveBeenCalledTimes(1);

    Reflect.deleteProperty(window, "navigation");
    const ask = vi.fn();
    release = guardPage(ask);
    goTo(1);
    expect(router).toHaveBeenCalledTimes(2);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("aroundNav", () => {
  it("lets the page change its own query, and then asks from there", () => {
    const ask = vi.fn();
    release = guardPage(ask);
    const navigate = vi.fn(() => {
      entry = 4;
    });
    aroundNav(navigate, `${location.pathname}?page=2`, { replace: true });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(`${location.pathname}?page=2`, { replace: true });
    expect(ask).not.toHaveBeenCalled();

    goTo(3);
    expect(entry).toBe(4);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
