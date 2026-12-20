"use server";

import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

export const getAllEntities = async (entity_name: string): Promise<ActionResult> => {
  try {
    const res = await axios({
      method: "GET",
      baseURL: process.env.NEXT_PUBLIC_API_URL,
      url: `/api/${entity_name}`,
    });

    return {
      data: res.data,
      status: res.status,
    };
  } catch (error) {
    return toActionError(error);
  }
};
