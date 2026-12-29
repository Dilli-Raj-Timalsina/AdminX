import { useSyncExternalStore } from "react";

/** "system" follows the setting of the browser or the operating system, also while the page is open. */
export type Theme = "system" | "light" | "dark";

/** Where the choice is kept, in localStorage. public/theme.js reads it too, before the page is drawn. */
export const THEME_KEY = "adminx-theme";

const readTheme = (): Theme => {
  try {
    const chosen = localStorage.getItem(THEME_KEY);
    return chosen === "light" || chosen === "dark" ? chosen : "system";
  } catch {
    return "system"; // The browser keeps no data for this site.
  }
};

let theme = readTheme();
const listeners = new Set<() => void>();
const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)");

const isDark = () => theme === "dark" || (theme === "system" && Boolean(systemDark?.matches));

/** Applies the theme: Tailwind's `dark:` classes and the colors in globals.css depend on this class. */
const apply = () => {
  document.documentElement.classList.toggle("dark", isDark());
  for (const listener of listeners) listener();
};

systemDark?.addEventListener("change", apply);
// Another tab changed it. The key is null when it cleared everything.
window.addEventListener("storage", ({ key }) => {
  if (key !== THEME_KEY && key !== null) return;
  theme = readTheme();
  apply();
});
apply();

/** Changes the theme, and remembers it in this browser. */
export const setTheme = (next: Theme) => {
  theme = next;
  try {
    if (next === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    // It can't be remembered, and still counts until the page is closed.
  }
  apply();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The chosen theme, and whether the page is dark now. */
export const useTheme = () => ({
  theme: useSyncExternalStore(subscribe, () => theme),
  isDark: useSyncExternalStore(subscribe, isDark),
});
