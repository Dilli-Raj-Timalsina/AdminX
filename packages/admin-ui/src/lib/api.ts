import { getConfig } from "@/lib/config";

/** An item of the API's `responseObject.errors` on 400 and 409 responses. */
type ApiFieldError = { in?: string; path?: Array<string | number>; message?: string };
type ApiBody = { success?: boolean; message?: string; responseObject?: any };

/**
 * What every API call resolves to: `error` is set when the request failed, and `fieldErrors` holds the API's message
 * for each input it rejected, by column name.
 */
export type ActionResult = { data?: any; error?: string; status: number; fieldErrors?: Record<string, string> };

/** Column filters as query parameters: "price[gte]" to its values. */
export type Filters = Record<string, string[]>;

/**
 * The list endpoint's query parameters. `sort` is like "-created_at,name", and `include` names the records to read
 * along with the rows that refer to them, like "author,editor". Leave out `search` when there's none.
 */
export type ListParams = {
  page: number;
  pageSize: number;
  sort?: string;
  search?: string;
  include?: string;
  filters?: Filters;
};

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

/** Sends JSON, or a CSV file as it is. `errors` are the API's own, for the caller to make sense of. */
const send = async (
  method: string,
  path: string,
  body?: unknown,
): Promise<ActionResult & { errors?: ApiFieldError[] }> => {
  const isFile = body instanceof Blob;
  try {
    const response = await fetch(`${getConfig().paths.api}${path}`, {
      method,
      headers:
        body === undefined
          ? { accept: "application/json" }
          : { "content-type": isFile ? "text/csv" : "application/json" },
      body: body === undefined || isFile ? body : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await response.json().catch(() => undefined)) as ApiBody | undefined;
    if (response.ok) return { data, status: response.status };
    return {
      error: data?.message ?? `The API answered ${response.status} ${response.statusText}`.trim(),
      status: response.status,
      errors: data?.responseObject?.errors,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not reach the API", status: 0 };
  }
};

const request = async (method: string, path: string, body?: unknown): Promise<ActionResult> => {
  const { errors, ...result } = await send(method, path, body);
  return result.status && result.error !== undefined ? { ...result, fieldErrors: toFieldErrors(errors) } : result;
};

const entityPath = (table: string, id?: string) =>
  `/${encodeURIComponent(table)}${id === undefined ? "" : `/${encodeURIComponent(id)}`}`;

/** Adds what decides which rows there are, and their order. */
const addSelection = (
  query: URLSearchParams,
  { sort, search, filters = {} }: Omit<ListParams, "page" | "pageSize">,
) => {
  if (sort) query.set("sort", sort);
  if (search) query.set("search", search);
  for (const [key, values] of Object.entries(filters)) {
    for (const value of values) query.append(key, value);
  }
  return query;
};

/** One page of an entity's rows. On success, `data.responseObject` is `{ rows, total, page, pageSize }`. */
export const getAllEntities = (table: string, params: ListParams) => {
  const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
  if (params.include) query.set("include", params.include);
  return request("GET", `${entityPath(table)}?${addSelection(query, params)}`);
};

/** Where a list's rows are as a CSV file: those on all its pages. `apiPath` is where the API is served. */
export const exportUrl = (apiPath: string, table: string, params: ListParams) => {
  const query = addSelection(new URLSearchParams(), params).toString();
  return `${apiPath}${entityPath(table)}/export${query ? `?${query}` : ""}`;
};

/** What's wrong in a file. `row` counts as a spreadsheet does, and is missing when it's about the whole file. */
export type ImportProblem = { row?: number; column?: string; message: string };

/**
 * Creates a record for each row of a CSV file, or none when something in it is wrong: `problems` then says where. With
 * `update`, rows with the id of a record change that one. On success, `data.responseObject` is `{ created, updated }`.
 */
export const importEntities = async (
  table: string,
  file: Blob,
  { update }: { update: boolean },
): Promise<ActionResult & { problems: ImportProblem[] }> => {
  const { errors = [], ...result } = await send(
    "POST",
    `${entityPath(table)}/import${update ? "?existing=update" : ""}`,
    file,
  );
  const problems = errors.flatMap(({ path = [], message }) => {
    const row = path.find((part) => typeof part === "number");
    const column = path.find((part) => typeof part === "string");
    return message ? [{ message, ...(row !== undefined && { row }), ...(column !== undefined && { column }) }] : [];
  });
  return { ...result, problems };
};

/**
 * One row, by id. On success, `data.responseObject` is the row, with the records that `include` names; when there's
 * none, `status` is 404.
 */
export const getEntity = (id: string, table: string, include?: string) =>
  request("GET", `${entityPath(table, id)}${include ? `?${new URLSearchParams({ include })}` : ""}`);

/** The number of rows of an entity, or undefined when the API can't say. */
export const countEntities = async (table: string) => {
  const result = await request("GET", `${entityPath(table)}?page=1&pageSize=1`);
  const total = result.data?.responseObject?.total;
  return typeof total === "number" ? total : undefined;
};

export const createEntity = (table: string, data: unknown) => request("POST", entityPath(table), data);

export const editEntity = (id: string, table: string, data: unknown) => request("PATCH", entityPath(table, id), data);

export const deleteEntity = (id: string, table: string) => request("DELETE", entityPath(table, id));
