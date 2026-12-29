import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Filters } from "@/lib/api";
import { fromDateTimeInput, takesTime, toDateInputValue } from "@/lib/entity-form";
import { filterable } from "@/lib/list-state";
import { type FilterOperator, type IEntity, filterOperators } from "adminxjs/entities";
import { X } from "lucide-react";

type Field = IEntity["fields"][number];

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";

interface FilterBarProps {
  entity: IEntity;
  filters: Filters;
  onChange: (filters: Filters) => void;
}

export function FilterBar({ entity, filters, onChange }: FilterBarProps) {
  const fields = filterable(entity);
  const set = (key: string, values: string[]) => {
    const next = { ...filters };
    const kept = values.filter(Boolean);
    if (kept.length) next[key] = kept;
    else delete next[key];
    onChange(next);
  };

  /** A box that applies its value on Enter or when it loses focus. */
  const box = (field: Field, operator: FilterOperator, label: string) => {
    const key = `${field.dbConfig.columnName}[${operator}]`;
    const { type } = field.dbConfig;
    const isTime = takesTime(field);
    const inputType = isTime
      ? "datetime-local"
      : type === "date"
        ? "date"
        : operator === "contains" || operator === "eq"
          ? "text"
          : "number";
    const current = filters[key]?.[0] ?? "";
    const shown = isTime ? toDateInputValue(field, current) : current;
    const apply = (value: string) => {
      if (value === shown) return;
      set(key, [isTime ? (fromDateTimeInput(field, value) ?? "") : value]);
    };
    return (
      <Input
        key={`${key}=${current}`}
        type={inputType}
        step="any"
        aria-label={`${field.inputOptions.label} ${label}`}
        placeholder={label}
        defaultValue={shown}
        onBlur={(event) => apply(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && apply(event.currentTarget.value)}
        className="w-40"
      />
    );
  };

  /** A yes/no style dropdown for one operator. */
  const choice = (field: Field, operator: FilterOperator, label: string, options: [string, string][]) => {
    const key = `${field.dbConfig.columnName}[${operator}]`;
    return (
      <select
        aria-label={`${field.inputOptions.label} ${label}`}
        className={SELECT_CLASS}
        value={filters[key]?.[0] ?? ""}
        onChange={(event) => set(key, [event.target.value])}
      >
        <option value="">Either</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    );
  };

  const control = (field: Field) => {
    const operators = filterOperators(field);
    const options = field.inputOptions.selectOptions;
    const listOperator = operators.includes("has") ? "has" : options && operators.includes("in") ? "in" : undefined;
    if (listOperator && options) {
      const key = `${field.dbConfig.columnName}[${listOperator}]`;
      const chosen = filters[key] ?? [];
      return options.map((option) => {
        const value = String(option.value);
        return (
          <label key={value} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(value)}
              onChange={(event) =>
                set(key, event.target.checked ? [...chosen, value] : chosen.filter((item) => item !== value))
              }
            />
            {option.label}
          </label>
        );
      });
    }
    if (field.dbConfig.type === "boolean") {
      return choice(field, "eq", "value", [
        ["true", "Yes"],
        ["false", "No"],
      ]);
    }
    if (operators.includes("gte")) {
      return (
        <>
          {box(field, "gte", "from")}
          {box(field, "lte", "to")}
        </>
      );
    }
    if (operators.includes("contains")) return box(field, "contains", "contains");
    return operators.includes("eq") ? box(field, "eq", "is") : null;
  };

  const chips = Object.entries(filters).map(([key, values]) => {
    const [column, operator] = key.slice(0, -1).split("[");
    const field = fields.find((item) => item.dbConfig.columnName === column);
    const names = values.map(
      (value) => field?.inputOptions.selectOptions?.find((option) => String(option.value) === value)?.label ?? value,
    );
    const words: Record<string, string> = { gte: "from", lte: "to", contains: "contains", has: "has", in: "is" };
    const text =
      operator === "null"
        ? values[0] === "true"
          ? "is empty"
          : "is not empty"
        : `${words[operator ?? ""] ?? "is"} ${names.join(", ")}`;
    return { key, label: `${field?.inputOptions.label ?? column} ${text}` };
  });

  if (fields.length === 0) return null;
  return (
    <div className="mx-10 mt-4">
      <details>
        <summary className="cursor-pointer text-sm font-medium">Filters</summary>
        <div className="mt-3 grid gap-3 rounded-md border p-4">
          {fields.map((field) => (
            <fieldset key={field.dbConfig.columnName} className="flex flex-wrap items-center gap-3">
              <legend className="mb-1 text-sm text-slate-600 dark:text-slate-400">{field.inputOptions.label}</legend>
              {control(field)}
              {filterOperators(field).includes("null") &&
                choice(field, "null", "empty", [
                  ["true", "Empty"],
                  ["false", "Not empty"],
                ])}
            </fieldset>
          ))}
        </div>
      </details>
      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <Button key={chip.key} variant="outline" size="sm" onClick={() => set(chip.key, [])}>
              {chip.label}
              <X className="ml-1 h-3 w-3" aria-label="Remove" />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
