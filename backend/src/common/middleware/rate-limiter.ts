import { rateLimit } from "express-rate-limit";
import { StatusCodes } from "http-status-codes";

import { ServiceResponse } from "@/common/models/service-response";
import { env } from "@/common/utils/envConfig";

const rateLimiter = rateLimit({
  legacyHeaders: true,
  limit: env.COMMON_RATE_LIMIT_MAX_REQUESTS,
  message: ServiceResponse.failure("Too many requests, please try again later.", null, StatusCodes.TOO_MANY_REQUESTS),
  standardHeaders: true,
  windowMs: env.COMMON_RATE_LIMIT_WINDOW_MS,
});

export default rateLimiter;
