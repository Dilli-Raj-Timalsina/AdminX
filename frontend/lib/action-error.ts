import type { AxiosError } from "axios";

/** Turn an axios failure into a plain `{ error, status }` that is safe to show in a toast. */
export const toActionError = (error: unknown) => {
  const axiosError = error as AxiosError<{ message?: string }>;
  return {
    error: axiosError?.response?.data?.message ?? axiosError?.message ?? "An error occurred!",
    status: axiosError?.response?.status ?? 500,
  };
};

/** What every entity server action resolves to: `error` is set when the request failed. */
export type ActionResult = { data?: any; error?: string; status: number };
