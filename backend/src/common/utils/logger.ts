import { pino } from "pino";

import { env } from "@/common/utils/envConfig";

export const logger = pino({ name: "adminx", level: env.isTest ? "silent" : "info" });
