/** More sources for the directives of a Content Security Policy, such as { "img-src": ["https://cdn.example.com"] }. */
export type ContentSecurityPolicySources = Record<string, string[]>;

/**
 * The admin panel's policy. It loads only its own scripts, styles and images and calls only its own server, and no
 * other site may frame it. Styles allow 'unsafe-inline' because Radix injects <style> elements while dialogs and menus
 * are open; scripts never run inline.
 */
export const ADMIN_CONTENT_SECURITY_POLICY: Readonly<Record<string, readonly string[]>> = {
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

const DIRECTIVE = /^[a-z][a-z-]*$/;
// A source expression is one token: it can't hold whitespace, or the ; and , that separate directives and policies.
const SOURCE = /^[^\s;,]+$/;

const invalid = (message: string) => new Error(`AdminX: admin.contentSecurityPolicy ${message}`);

/**
 * The admin panel's Content-Security-Policy header: the default policy, with `extra` sources added to their
 * directives. A directive the default doesn't have starts from 'self' when it's a fetch directive, such as font-src,
 * since it no longer falls back to default-src. 'none' gives way to the sources added after it.
 */
export const contentSecurityPolicy = (extra: ContentSecurityPolicySources = {}): string => {
  const directives = new Map(
    Object.entries(ADMIN_CONTENT_SECURITY_POLICY).map(([name, sources]) => [name, [...sources]]),
  );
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
 * The headers every admin panel response carries, whatever the app set before: a Content Security Policy (none when
 * `policy` is false, for an app that sends its own), and headers that stop MIME sniffing, framing by other sites and
 * referrers leaking to them.
 */
export const adminSecurityHeaders = (policy: ContentSecurityPolicySources | false = {}): Record<string, string> => {
  const framed = policy !== false && (policy["frame-ancestors"]?.length ?? 0) > 0;
  return {
    ...(policy !== false && { "Content-Security-Policy": contentSecurityPolicy(policy) }),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    // same-origin, not no-referrer: with no-referrer, browsers send `Origin: null` on the panel's own POSTs.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    // For browsers without frame-ancestors. Left out when the policy lets other sites frame the panel.
    ...(!framed && { "X-Frame-Options": "DENY" }),
  };
};
