// Replaced with the package.json version when the package is built (see tsup.config.ts) and in tests.
declare const __ADMINX_VERSION__: string | undefined;

/** The installed AdminX version, such as "0.3.0". "0.0.0-dev" when running from source. */
export const VERSION: string = typeof __ADMINX_VERSION__ === "string" ? __ADMINX_VERSION__ : "0.0.0-dev";
