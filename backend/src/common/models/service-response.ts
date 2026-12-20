import { StatusCodes } from "http-status-codes";
import { z } from "zod";

export class ServiceResponse<T = null> {
  readonly success: boolean;
  readonly message: string;
  readonly responseObject: T;
  readonly statusCode: number;

  private constructor(success: boolean, message: string, responseObject: T, statusCode: number) {
    this.success = success;
    this.message = message;
    this.responseObject = responseObject;
    this.statusCode = statusCode;
  }

  static success<T>(message: string, responseObject: T, statusCode: number = StatusCodes.OK) {
    return new ServiceResponse(true, message, responseObject, statusCode);
  }

  static failure<T>(message: string, responseObject: T, statusCode: number = StatusCodes.BAD_REQUEST) {
    return new ServiceResponse(false, message, responseObject, statusCode);
  }
}

/** One problem with a request: where it is, and what to fix. Clients can show it next to the input it's about. */
export type FieldError = {
  in: "params" | "query" | "body";
  /** The property it's about, such as ["email"] or ["tags", 1]. Empty when it's about the whole part. */
  path: Array<string | number>;
  message: string;
};

/** The `responseObject` of a 400 or 409 response that names the inputs at fault. */
export type FieldErrors = { errors: FieldError[] };

export const FieldErrorsSchema = z.object({
  errors: z.array(
    z.object({
      in: z.enum(["params", "query", "body"]),
      path: z
        .array(z.union([z.string(), z.number()]))
        .describe('The property the error is about, such as ["email"]. Empty when it\'s about the whole request part.'),
      message: z.string(),
    }),
  ),
});

export const ServiceResponseSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    success: z.boolean(),
    message: z.string(),
    responseObject: dataSchema.optional(),
    statusCode: z.number(),
  });
