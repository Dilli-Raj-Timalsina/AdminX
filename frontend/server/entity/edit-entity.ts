"use server";

import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

export async function editEntity(id: string, entity_name: string, data: any): Promise<ActionResult> {
  try {
    const res = await axios({
      method: "PATCH",
      baseURL: process.env.NEXT_PUBLIC_API_URL,
      url: `/api/${entity_name}/${id}`,
      data: data,
    });

    return {
      data: res.data,
      status: res.status,
    };
  } catch (error) {
    return toActionError(error);
  }
}
