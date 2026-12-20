/**
 * Where AdminX reports what it does: tables it created, requests that failed. Pass your own to route these messages
 * into your app's logging, or `false` to turn them off.
 */
export interface Logger {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
  error(message: string, error?: unknown): void;
}

const PREFIX = "[adminx]";

const write =
  (method: "info" | "warn" | "error") =>
  (message: string, error?: unknown): void => {
    if (error === undefined) console[method](`${PREFIX} ${message}`);
    else console[method](`${PREFIX} ${message}`, error);
  };

/** Writes to the console, each line prefixed with [adminx]. */
export const consoleLogger: Logger = { info: write("info"), warn: write("warn"), error: write("error") };

const noop = () => {};

export const silentLogger: Logger = { info: noop, warn: noop, error: noop };

export const toLogger = (logger: Logger | false | undefined): Logger =>
  logger === false ? silentLogger : (logger ?? consoleLogger);
