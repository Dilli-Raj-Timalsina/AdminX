"use server";

import { revalidateTag } from "next/cache";
import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

export const deleteEntity = async (id: string, entity_name: string): Promise<ActionResult> => {
  try {
    const res = await axios({
      method: "DELETE",
      baseURL: process.env.NEXT_PUBLIC_API_URL,
      url: `/api/${entity_name}/${id}`,
      data: {
        id: id,
      },
    });

    revalidateTag(entity_name);

    return {
      data: res.data,
      status: res.status,
    };
  } catch (error) {
    return toActionError(error);
  }
};
