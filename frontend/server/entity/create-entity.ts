"use server";

import { revalidateTag } from "next/cache";
import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

export const createEntity = async (entity_name: string, data: any): Promise<ActionResult> => {
  try {
    const res = await axios({
      method: "POST",
      baseURL: process.env.NEXT_PUBLIC_API_URL,
      url: `/api/${entity_name}`,
      data: data,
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
