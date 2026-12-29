import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = join(__dirname, "../../..");
/** What index.html runs before the app. */
const script = readFileSync(join(root, "public/theme.js"), "utf8");
const isPageDark = () => document.documentElement.classList.contains("dark");

let system: { matches: boolean; change?: () => void };
beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  system = { matches: false };
  const query = {
    get matches() {
      return system.matches;
    },
    addEventListener: (_type: string, listener: () => void) => {
      system.change = listener;
    },
  };
  vi.stubGlobal("matchMedia", () => query);
  vi.resetModules();
});

const load = () => import("@/lib/theme");

describe("the theme", () => {
  it("is the same before the app loads and after", async () => {
    for (const chosen of [null, "light", "dark", "system", "nonsense"]) {
      for (const matches of [true, false]) {
        localStorage.clear();
        if (chosen) localStorage.setItem("adminx-theme", chosen);
        system.matches = matches;
        document.documentElement.className = "";
        new Function(script)();
        const before = isPageDark();
        expect(before, `${chosen}, ${matches}`).toBe(chosen === "dark" || (chosen !== "light" && matches));
        document.documentElement.className = "";
        vi.resetModules();
        await load();
        expect(isPageDark(), `${chosen}, ${matches}`).toBe(before);
      }
    }
  });

  it("follows the system until one is chosen, and again after that", async () => {
    const { setTheme, useTheme, THEME_KEY } = await load();
    const { result } = renderHook(() => useTheme());
    expect(result.current).toEqual({ theme: "system", isDark: false });
    const changeSystem = (matches: boolean) =>
      act(() => {
        system.matches = matches;
        system.change?.();
      });
    changeSystem(true);
    expect(result.current).toEqual({ theme: "system", isDark: true });
    expect(isPageDark()).toBe(true);

    act(() => setTheme("light"));
    expect(result.current).toEqual({ theme: "light", isDark: false });
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    changeSystem(true);
    expect(isPageDark()).toBe(false);

    act(() => setTheme("system"));
    expect(isPageDark()).toBe(true);
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it("changes when another tab changes it", async () => {
    const { useTheme, THEME_KEY } = await load();
    const { result } = renderHook(() => useTheme());
    localStorage.setItem(THEME_KEY, "dark");
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "something-else" })));
    expect(result.current.isDark).toBe(false);
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: THEME_KEY })));
    expect(result.current).toEqual({ theme: "dark", isDark: true });
  });

  it("works in a browser that keeps no data", async () => {
    const refuse = () => {
      throw new DOMException("Denied", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(() => new Function(script)()).not.toThrow();
    const { setTheme } = await load();
    setTheme("dark");
    expect(isPageDark()).toBe(true);
    vi.unstubAllGlobals();
  });
});

/** Dark text and light surfaces, which a dark page needs another color for. */
const LIGHT_ONLY =
  /^(?:[a-z-]+:)*(?:text-[a-z]+-(?:[5-9]00|950)|(?:bg|border)-[a-z]+-(?:50|[123]00)|bg-white|text-black)$/;

describe("the panel's fixed colors", () => {
  it("each have another one for dark pages next to them", () => {
    const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" });
    const missing = files
      .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"))
      .flatMap((file) => {
        const source = readFileSync(join(root, "src", file), "utf8");
        // A template can hold strings of its own, such as `ml-2 ${sorted ? "text-blue-700" : ""}`.
        const texts = [/"([^"\n]*)"/g, /`([^`\n]*)`/g]
          .flatMap((literal) => [...source.matchAll(literal)])
          .map(([, text]) => text.replace(/\$\{[^}]*\}/g, " ").split(/\s+/));
        return texts.flatMap((classes) =>
          classes
            .filter((name) => LIGHT_ONLY.test(name) && !name.startsWith("dark:"))
            .filter((name) => {
              // "hover:bg-slate-200" needs a "dark:hover:bg-…".
              const kind = name.replace(/(text|bg|border)-.*$/, "$1-");
              return !classes.some((other) => other.startsWith(`dark:${kind}`));
            })
            .map((name) => `${file}: ${name}`),
        );
      });
    expect(missing).toEqual([]);
  });
});
