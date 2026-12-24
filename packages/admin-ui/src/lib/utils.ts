import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * A record's page, as a path under the admin path. An id can be any text, so it's encoded. wouter decodes paths with
 * decodeURI, which turns %25 into % but leaves the likes of %2F alone; encoding % twice lets `recordId` undo the rest.
 */
export const recordHref = (table: string, id: unknown) =>
  `/${table}/${encodeURIComponent(String(id)).replaceAll("%25", "%2525")}`;

/** The id in a record page's path, from wouter's `id` parameter. */
export const recordId = (param: string) => {
  try {
    return decodeURIComponent(param);
  } catch {
    return param; // A path typed by hand, with a % that encodes nothing.
  }
};
