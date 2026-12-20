import type { AxiosError } from "axios";

/** An item of the API's `responseObject.errors` on 400 and 409 responses. */
type ApiFieldError = { in?: string; path?: Array<string | number>; message?: string };
type ApiErrorBody = { message?: string; responseObject?: { errors?: ApiFieldError[] } | null };

/** The API's errors about body properties, by column name: the first message for each. */
const toFieldErrors = (errors: ApiFieldError[] | undefined) => {
  const fieldErrors: Record<string, string> = {};
  for (const error of errors ?? []) {
    const column = error.path?.[0];
    if (error.in === "body" && typeof column === "string" && error.message && !(column in fieldErrors)) {
      fieldErrors[column] = error.message;
    }
  }
  return Object.keys(fieldErrors).length ? fieldErrors : undefined;
};

/** Turn an axios failure into a plain `{ error, status }` that is safe to show in a toast. */
export const toActionError = (error: unknown): ActionResult => {
  const axiosError = error as AxiosError<ApiErrorBody>;
  const body = axiosError?.response?.data;
  return {
    error: body?.message ?? axiosError?.message ?? "An error occurred!",
    status: axiosError?.response?.status ?? 500,
    fieldErrors: toFieldErrors(body?.responseObject?.errors),
  };
};

/**
 * What every entity server action resolves to: `error` is set when the request failed, and `fieldErrors` holds
 * the API's message for each input it rejected, by column name.
 */
export type ActionResult = { data?: any; error?: string; status: number; fieldErrors?: Record<string, string> };
