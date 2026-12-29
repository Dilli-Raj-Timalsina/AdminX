import type { AroundNavHandler } from "wouter";

/** What goes on once the changes on a page may be lost, such as going to another page. */
export type Leave = () => void;

type Guard = {
  /** Asks the person first. It calls `leave` when they agree. */
  ask: (leave: Leave) => void;
  /** The page's place in the tab's history. */
  entry: number | undefined;
  /** The step in the history to ask about, once the browser is back at the page. */
  leave?: Leave;
};

let guard: Guard | undefined;

/** The place of the current page in the tab's history. Undefined in browsers without the Navigation API. */
const currentEntry = () =>
  (window as { navigation?: { currentEntry?: { index: number } | null } }).navigation?.currentEntry?.index;

/** The router's `aroundNav`: asks before a link or `navigate()` leaves a guarded page. */
export const aroundNav: AroundNavHandler = (navigate, to, options) => {
  const guarded = guard;
  const leave = () => navigate(to, options);
  if (!guarded) return leave();
  if (new URL(to, location.href).pathname !== location.pathname) return guarded.ask(leave);
  // Only the query changes, as when a list is searched, and the page stays.
  leave();
  guarded.entry = currentEntry();
};

/**
 * The browser has already gone to another entry of the history when it says so. This goes back to the guarded page
 * before the router hears of it, which would remove the page and its form, and asks once it's there.
 */
const onPopState = (event: PopStateEvent) => {
  const entry = currentEntry();
  if (!guard || guard.entry === undefined || entry === undefined) return;
  const distance = entry - guard.entry;
  if (distance !== 0) {
    event.stopImmediatePropagation();
    guard.leave = () => history.go(distance);
    history.go(-distance);
  } else if (guard.leave) {
    event.stopImmediatePropagation();
    guard.ask(guard.leave);
    guard.leave = undefined;
  }
};
// Added when this file loads, because browsers call these listeners in the order they were added, and the router adds
// its own when the panel first renders. Chromium ignores `capture` here.
window.addEventListener("popstate", onPopState);

const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * Asks before the page is left, until the returned function is called: by a link, with the Back and Forward buttons,
 * and, in the browser's own words, when it's reloaded or closed.
 */
export const guardPage = (ask: Guard["ask"]): (() => void) => {
  const own: Guard = { ask, entry: currentEntry() };
  guard = own;
  window.addEventListener("beforeunload", onBeforeUnload);
  return () => {
    if (guard !== own) return;
    guard = undefined;
    window.removeEventListener("beforeunload", onBeforeUnload);
  };
};
