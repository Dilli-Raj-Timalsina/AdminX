import { INTEGER_RANGES, MAX_LENGTHS, type Reference } from "adminxjs/entities";
import type { ControllerRenderProps } from "react-hook-form";

import { RecordSelect } from "@/components/admin/form/record-select";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type EntityField, takesTime } from "@/lib/entity-form";
import type { Row } from "@/lib/records";

/** Select items can't have an empty value, so the choice that clears a nullable select uses this one. */
const NONE = "__none__";

type FieldInputProps = {
  field: EntityField;
  /** The `field` that react-hook-form's FormField passes to its render function. */
  control: ControllerRenderProps<Record<string, any>, string>;
  /** What the field refers to, if it holds the id of another record. */
  reference?: Reference;
  /** The record it refers to now, if it was read along with the one that's edited. */
  record?: Row | null;
  disabled?: boolean;
  // FormControl passes these so the label, description and error message point at the input.
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

/**
 * The input for one entity field, chosen by its `inputOptions.type`. The create form and the edit dialog both
 * render fields with it. Values are what lib/entity-form expects: text, a boolean for a checkbox, or a list for a
 * multi-select.
 */
export function FieldInput({ field, control, reference, record, disabled, ...a11y }: FieldInputProps) {
  const { type, placeholder, label, selectOptions = [] } = field.inputOptions;
  const { value, onChange, onBlur, name, ref } = control;
  const text = typeof value === "string" ? value : "";

  switch (type) {
    case "checkbox":
      return (
        <Checkbox
          {...a11y}
          ref={ref}
          name={name}
          checked={value === true}
          onCheckedChange={(checked) => onChange(checked === true)}
          onBlur={onBlur}
          disabled={disabled}
        />
      );

    case "multi-select": {
      const chosen: string[] = Array.isArray(value) ? value : [];
      return (
        <fieldset
          {...a11y}
          aria-label={label}
          className="flex flex-wrap gap-x-5 gap-y-2 rounded-md border border-input px-3 py-2"
        >
          {selectOptions.map((option) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox inside is the control.
            <label key={option.value} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={chosen.includes(option.value)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked === true ? [...chosen, option.value] : chosen.filter((choice) => choice !== option.value),
                  )
                }
                onBlur={onBlur}
                disabled={disabled}
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      );
    }

    case "select":
      if (reference) {
        return (
          <RecordSelect
            {...a11y}
            ref={ref}
            name={name}
            target={reference.target}
            value={text}
            onChange={onChange}
            onBlur={onBlur}
            record={record}
            optional={field.dbConfig.nullable}
            placeholder={placeholder}
            disabled={disabled}
          />
        );
      }
      return (
        <Select
          name={name}
          value={text}
          onValueChange={(choice) => onChange(choice === NONE ? "" : choice)}
          disabled={disabled}
        >
          <SelectTrigger {...a11y} ref={ref} onBlur={onBlur}>
            <SelectValue placeholder={placeholder ?? "Choose an option"} />
          </SelectTrigger>
          <SelectContent>
            {field.dbConfig.nullable && <SelectItem value={NONE}>None</SelectItem>}
            {selectOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case "number": {
      const range = INTEGER_RANGES[field.dbConfig.type];
      return (
        <Input
          {...a11y}
          ref={ref}
          name={name}
          type="number"
          inputMode={range ? "numeric" : "decimal"}
          step={range ? 1 : "any"}
          min={field.saveOptions?.min ?? range?.[0]}
          max={field.saveOptions?.max ?? range?.[1]}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          disabled={disabled}
        />
      );
    }

    case "date":
      return (
        <Input
          {...a11y}
          ref={ref}
          name={name}
          type={takesTime(field) ? "datetime-local" : "date"}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          disabled={disabled}
        />
      );

    case "json":
      return (
        <Textarea
          {...a11y}
          ref={ref}
          name={name}
          rows={5}
          spellCheck={false}
          className="font-mono text-sm"
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder ?? '{ "key": "value" }'}
          disabled={disabled}
        />
      );

    case "textarea":
      return (
        <Textarea
          {...a11y}
          ref={ref}
          name={name}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          disabled={disabled}
        />
      );

    case "uuid":
      return (
        <Input
          {...a11y}
          ref={ref}
          name={name}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder ?? "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b"}
          disabled={disabled}
        />
      );

    default:
      return (
        <Input
          {...a11y}
          ref={ref}
          name={name}
          inputMode={field.saveOptions?.format}
          maxLength={MAX_LENGTHS[field.dbConfig.type]}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          disabled={disabled}
        />
      );
  }
}
