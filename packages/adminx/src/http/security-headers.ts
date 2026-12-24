import type { RequestHandler } from "express";

/** More sources for the directives of a Content Security Policy, such as { "img-src": ["https://cdn.example.com"] }. */
export type ContentSecurityPolicySources = Record<string, string[]>;

type Policy = Readonly<Record<string, readonly string[]>>;

/**
 * The admin panel's policy. It loads only its own scripts, styles and images and calls only its own server, and no
 * other site may frame it. Styles allow 'unsafe-inline' because Radix injects <style> elements while dialogs and menus
 * are open; scripts never run inline.
 */
export const ADMIN_CONTENT_SECURITY_POLICY: Policy = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "connect-src": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],
};

/**
 * The API docs' policy. Swagger UI's scripts and stylesheet are AdminX's own files, its icons are data: images, and
 * Try it out calls the API on the same server. No other site may frame the page, so none can trick a visitor into
 * sending a request.
 */
export const DOCS_CONTENT_SECURITY_POLICY: Policy = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "connect-src": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
};

const DIRECTIVE = /^[a-z][a-z-]*$/;
// A source expression is one token: it can't hold whitespace, or the ; and , that separate directives and policies.
const SOURCE = /^[^\s;,]+$/;

/** A part of AdminX that has pages: its own policy, and the option that adds to it, for errors. */
type Part = { policy: Policy; option: string };
const ADMIN: Part = { policy: ADMIN_CONTENT_SECURITY_POLICY, option: "admin.contentSecurityPolicy" };
const DOCS: Part = { policy: DOCS_CONTENT_SECURITY_POLICY, option: "docs.contentSecurityPolicy" };

/**
 * A part's Content-Security-Policy header: its own policy, with `extra` sources added to their
 * directives. A directive the default doesn't have starts from 'self' when it's a fetch directive, such as font-src,
 * since it no longer falls back to default-src. 'none' gives way to the sources added after it.
 */
export const contentSecurityPolicy = (
  extra: ContentSecurityPolicySources = {},
  { policy, option }: Part = ADMIN,
): string => {
  const invalid = (message: string) => new Error(`AdminX: ${option} ${message}`);
  const directives = new Map(Object.entries(policy).map(([name, sources]) => [name, [...sources]]));
  for (const [name, sources] of Object.entries(extra)) {
    if (!DIRECTIVE.test(name)) throw invalid(`has a directive ${JSON.stringify(name)}, which isn't a directive name`);
    if (!Array.isArray(sources)) throw invalid(`gives ${name} ${JSON.stringify(sources)}: give it a list of sources`);
    const bad = sources.find((source) => typeof source !== "string" || !SOURCE.test(source));
    if (bad !== undefined) {
      throw invalid(
        `gives ${name} the source ${JSON.stringify(bad)}, which isn't one source, such as "https://cdn.example.com"`,
      );
    }
    const current = directives.get(name) ?? (name.endsWith("-src") ? ["'self'"] : []);
    const merged = sources.length > 0 ? current.filter((source) => source !== "'none'") : current;
    for (const source of sources) if (!merged.includes(source)) merged.push(source);
    directives.set(name, merged);
  }
  return [...directives].map(([name, sources]) => [name, ...sources].join(" ")).join("; ");
};

/**
 * The headers every response of a part carries, whatever the app set before: a Content Security Policy (none when
 * `extra` is false, for an app that sends its own), and headers that stop MIME sniffing, framing by other sites and
 * referrers leaking to them.
 */
const securityHeaders = (part: Part, extra: ContentSecurityPolicySources | false): Record<string, string> => {
  const framed = extra !== false && (extra["frame-ancestors"]?.length ?? 0) > 0;
  return {
    ...(extra !== false && { "Content-Security-Policy": contentSecurityPolicy(extra, part) }),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    // same-origin, not no-referrer: with no-referrer, browsers send `Origin: null` on the page's own POSTs.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    // For browsers without frame-ancestors. Left out when the policy lets other sites frame the page.
    ...(!framed && { "X-Frame-Options": "DENY" }),
  };
};

/** The admin panel's headers. `extra` is admin.contentSecurityPolicy. */
export const adminSecurityHeaders = (extra: ContentSecurityPolicySources | false = {}) => securityHeaders(ADMIN, extra);

/** The API docs' headers. `extra` is docs.contentSecurityPolicy. */
export const docsSecurityHeaders = (extra: ContentSecurityPolicySources | false = {}) => securityHeaders(DOCS, extra);

/** Sets the headers on every response, replacing what the app may have set before. */
export const setHeaders =
  (headers: Record<string, string>): RequestHandler =>
  (_req, res, next) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    next();
  };
