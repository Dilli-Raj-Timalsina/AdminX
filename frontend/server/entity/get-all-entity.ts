"use server";

import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

/** The list endpoint's query parameters. `sort` is like "-created_at,name"; leave out `search` when there's none. */
export type ListParams = {
  page: number;
  pageSize: number;
  sort?: string;
  search?: string;
};

/** One page of an entity's rows. On success, `data.responseObject` is `{ rows, total, page, pageSize }`. */
export const getAllEntities = async (entity_name: string, params: ListParams): Promise<ActionResult> => {
  try {
    const res = await axios({
      method: "GET",
      baseURL: process.env.NEXT_PUBLIC_API_URL,
      url: `/api/${entity_name}`,
      params,
    });

    return {
      data: res.data,
      status: res.status,
    };
  } catch (error) {
    return toActionError(error);
  }
};
