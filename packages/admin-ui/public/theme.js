// Chooses between light and dark before the page is drawn, so that a dark page never flashes white. It's a file because
// the panel's Content Security Policy allows no inline scripts. src/lib/theme.ts takes over once the app has loaded.
(() => {
  let chosen = null;
  try {
    chosen = localStorage.getItem("adminx-theme");
  } catch {
    // The browser keeps no data for this site, so there's no choice to remember.
  }
  const isDark = chosen === "dark" || (chosen !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", isDark);
})();
