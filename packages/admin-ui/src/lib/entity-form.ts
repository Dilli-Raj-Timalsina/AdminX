import type { IDbColumnType, IEntity, IEntityField } from "adminxjs/entities";
import { z } from "zod";

export type EntityField = IEntityField<IDbColumnType>;

/** A create form starts empty; an edit form starts from the record and also shows its read-only fields. */
export type FormMode = "create" | "edit";

/** Whether the field appears in a form: never when hidden, and only when editing if it's read-only. */
export const isShownInForm = (field: EntityField, mode: FormMode) =>
  !field.inputOptions.hidden && (mode === "edit" || !field.inputOptions.readOnly);

/** Whether a form can change the field. */
export const isEditable = (field: EntityField) => !field.inputOptions.hidden && !field.inputOptions.readOnly;

/** Whether a date input also takes a time: for timestamp and timestamptz columns. */
export const takesTime = (field: EntityField) =>
  field.dbConfig.type === "timestamp" || field.dbConfig.type === "timestamptz";

/** The range of whole-number columns, the same limits the API checks. */
export const INTEGER_RANGES: Partial<Record<IDbColumnType, readonly [number, number]>> = {
  smallint: [-32_768, 32_767],
  integer: [-2_147_483_648, 2_147_483_647],
};

/** The most characters a string column holds. */
export const MAX_LENGTHS: Partial<Record<IDbColumnType, number>> = { char: 1, varchar: 255 };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pad = (value: number) => String(value).padStart(2, "0");

/** A stored date or date-time as a date input's value, in the browser's time zone. */
const toDateInputValue = (field: EntityField, value: string) => {
  if (!takesTime(field) && DATE_ONLY.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return takesTime(field) ? `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
};

/**
 * What an input holds for a stored value: a boolean for a checkbox, a list for a multi-select, and text for the
 * rest. Empty values become empty text.
 */
export const toInputValue = (field: EntityField, value: unknown): unknown => {
  switch (field.inputOptions.type) {
    case "checkbox":
      return value === true;
    case "multi-select":
      return Array.isArray(value) ? value.map(String) : [];
    case "json":
      return value === null || value === undefined ? "" : JSON.stringify(value, null, 2);
    case "date":
      return typeof value === "string" && value ? toDateInputValue(field, value) : "";
    default:
      return value === null || value === undefined ? "" : String(value);
  }
};

/** A form's starting values: the record's, or empty ones for a new record. */
export const initialFormValues = (entity: IEntity, mode: FormMode, record: Record<string, unknown> = {}) =>
  Object.fromEntries(
    entity.fields
      .filter((field) => isShownInForm(field, mode))
      .map((field) => [field.dbConfig.columnName, toInputValue(field, record[field.dbConfig.columnName])]),
  );

const fail = (ctx: z.RefinementCtx, message: string) => {
  ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  return z.NEVER;
};

/**
 * Turns an input's value into what the API takes, or reports what's wrong. An empty input becomes null for a
 * nullable column; otherwise it's an error, except for text inputs that aren't `required`.
 */
const valueSchema = (field: EntityField): z.ZodTypeAny => {
  const { label, required } = field.inputOptions;
  const { type, nullable = false } = field.dbConfig;
  const options = field.inputOptions.selectOptions ?? [];
  const empty = (ctx: z.RefinementCtx) => (nullable ? null : fail(ctx, `${label} is required`));

  switch (field.inputOptions.type) {
    case "checkbox":
      return z.boolean();

    case "multi-select": {
      const allowed = new Set(options.map((option) => option.value));
      return z.array(z.string()).transform((chosen, ctx) => {
        if (chosen.some((value) => !allowed.has(value))) return fail(ctx, "Choose from the listed options");
        if (required && chosen.length === 0) return fail(ctx, "Choose at least one option");
        return chosen;
      });
    }

    case "select":
      return z.string().transform((value, ctx) => {
        if (!value) return nullable ? null : fail(ctx, "Choose an option");
        if (options.length && !options.some((option) => option.value === value)) {
          return fail(ctx, "Choose one of the listed options");
        }
        return value;
      });

    case "number":
      return z.string().transform((text, ctx) => {
        if (!text.trim()) return empty(ctx);
        const value = Number(text);
        if (!Number.isFinite(value)) return fail(ctx, "Enter a number");
        const range = INTEGER_RANGES[type];
        if (range && !Number.isInteger(value)) return fail(ctx, "Enter a whole number");
        if (range && (value < range[0] || value > range[1])) {
          return fail(ctx, `Enter a number from ${range[0].toLocaleString()} to ${range[1].toLocaleString()}`);
        }
        return value;
      });

    case "date":
      return z.string().transform((text, ctx) => {
        if (!text) return empty(ctx);
        if (!takesTime(field)) return DATE_ONLY.test(text) ? text : fail(ctx, "Enter a date");
        // A datetime-local value has no time zone, so the browser's applies.
        const date = new Date(text);
        return Number.isNaN(date.getTime()) ? fail(ctx, "Enter a date and time") : date.toISOString();
      });

    case "json":
      return z.string().transform((text, ctx) => {
        if (!text.trim()) return empty(ctx);
        try {
          return JSON.parse(text);
        } catch (error) {
          return fail(ctx, `Enter valid JSON. ${(error as Error).message}`);
        }
      });

    case "uuid":
      return z.string().transform((text, ctx) => {
        const value = text.trim();
        if (!value) return empty(ctx);
        return UUID.test(value) ? value : fail(ctx, "Enter a UUID, such as 9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b");
      });

    default:
      return z.string().transform((text, ctx) => {
        const value = field.saveOptions?.trim ? text.trim() : text;
        if (!value) {
          if (required) return fail(ctx, `${label} is required`);
          if (nullable) return null;
        }
        const maxLength = MAX_LENGTHS[type];
        if (maxLength && value.length > maxLength) {
          return fail(ctx, `${label} can be at most ${maxLength} character${maxLength === 1 ? "" : "s"}`);
        }
        return value;
      });
  }
};

/** A field's schema, with the entity's own `saveOptions.validate` applied to the converted value, as the API does. */
const fieldSchema = (field: EntityField): z.ZodTypeAny => {
  const validate = field.saveOptions?.validate;
  if (!validate) return valueSchema(field);
  return valueSchema(field).superRefine((value, ctx) => {
    if (value === null || value === undefined) return;
    let error: string | undefined;
    try {
      error = validate(value)?.error;
    } catch {
      error = "Invalid value";
    }
    if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
  });
};

/**
 * The form's schema: it checks what the inputs hold and turns it into the values the API takes. Read-only fields
 * are left out, so they're never sent.
 */
export const buildFormSchema = (entity: IEntity) =>
  z.object(
    Object.fromEntries(
      entity.fields.filter(isEditable).map((field) => [field.dbConfig.columnName, fieldSchema(field)]),
    ),
  );
