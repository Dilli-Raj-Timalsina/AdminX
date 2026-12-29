import { zodResolver } from "@hookform/resolvers/zod";
import { type IEntity, referencesOf } from "adminxjs/entities";
import { useEffect, useMemo, useState } from "react";
import { useForm, useFormState } from "react-hook-form";

import { FieldInput } from "@/components/admin/form/field-input";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import type { ActionResult } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { type FormMode, buildFormSchema, initialFormValues, isEditable, isShownInForm } from "@/lib/entity-form";
import type { Row } from "@/lib/records";

type FormBuilderProps = {
  entity: IEntity;
  /** "edit" starts from `initialData`, shows read-only fields too, and submits only the fields that changed. */
  mode?: FormMode;
  /** The record to edit. With the records it refers to in it, their names show at once. */
  initialData?: Row;
  /**
   * Saves the values, already converted to what the API takes. Return the API call's result, so that the API's
   * messages about particular fields, such as a `saveOptions.validate` error, appear on those fields.
   */
  onSubmit: (values: Record<string, unknown>) => Promise<ActionResult | void>;
  /** When editing: called instead of `onSubmit` if nothing changed. */
  onUnchanged?: () => void;
  /** Told whether the form holds changes that aren't saved, and `false` when it's removed. Pass a stable function. */
  onDirtyChange?: (isDirty: boolean) => void;
  submitLabel?: string;
};

/** The form for creating or editing a record of any entity, built from its field definitions. */
export function FormBuilder({
  entity,
  mode = "create",
  initialData,
  onSubmit,
  onUnchanged,
  onDirtyChange,
  submitLabel = "Save",
}: FormBuilderProps) {
  const { entities } = useConfig();
  const references = useMemo(() => referencesOf(entity, entities), [entity, entities]);
  const schema = useMemo(() => buildFormSchema(entity), [entity]);
  const defaults = useMemo(() => initialFormValues(entity, mode, initialData), [entity, mode, initialData]);
  const form = useForm<Record<string, any>>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  // True from the click until onSubmit settles, validation included, so a second click can't save twice.
  const { isSubmitting, isDirty } = useFormState({ control: form.control });
  const [formErrors, setFormErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!isDirty) return;
    onDirtyChange?.(true);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const handleValid = async (values: Record<string, unknown>) => {
    setFormErrors([]);
    // An edit sends only what changed, so values nobody touched can't fail rules added since they were saved.
    const changed = (column: string) => JSON.stringify(form.getValues(column)) !== JSON.stringify(defaults[column]);
    const data =
      mode === "edit" ? Object.fromEntries(Object.entries(values).filter(([column]) => changed(column))) : values;
    if (mode === "edit" && Object.keys(data).length === 0) {
      onUnchanged?.();
      return;
    }

    const result = await onSubmit(data);
    // Put the API's messages on their inputs, and bring the first one into view.
    const entries = Object.entries(result?.fieldErrors ?? {});
    const fieldErrors = entries.filter(([column]) => column in values);
    fieldErrors.forEach(([column, message], index) =>
      form.setError(column, { type: "server", message }, { shouldFocus: index === 0 }),
    );
    // Errors for fields without an input (such as hidden or read-only fields on create) stay visible above Save.
    const unshownErrors = entries
      .filter(([column]) => !(column in values))
      .map(([column, message]) => {
        const field = entity.fields.find((item) => item.dbConfig.columnName === column);
        const label = field?.inputOptions.label ?? column;
        return message.toLowerCase().startsWith(label.toLowerCase()) ? message : `${label}: ${message}`;
      });
    setFormErrors(unshownErrors);
  };

  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(handleValid)} className="space-y-6">
        {entity.fields
          .filter((entityField) => isShownInForm(entityField, mode))
          .map((entityField) => {
            const { label, helpText, type } = entityField.inputOptions;
            const reference = references.find(({ field }) => field === entityField);
            return (
              <FormField
                key={entityField.dbConfig.columnName}
                control={form.control}
                name={entityField.dbConfig.columnName}
                render={({ field }) => {
                  const input = (
                    <FormControl>
                      <FieldInput
                        field={entityField}
                        control={field}
                        reference={reference}
                        record={reference && initialData?.[reference.name]}
                        disabled={!isEditable(entityField)}
                      />
                    </FormControl>
                  );
                  return (
                    <FormItem>
                      {type === "checkbox" ? (
                        <div className="flex items-center gap-2">
                          {input}
                          <FormLabel>{label}</FormLabel>
                        </div>
                      ) : (
                        <>
                          <FormLabel>{label}</FormLabel>
                          {input}
                        </>
                      )}
                      {helpText && <FormDescription>{helpText}</FormDescription>}
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            );
          })}
        {formErrors.length > 0 && (
          <div
            role="alert"
            className="space-y-1 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {formErrors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}
        <Button type="submit" isLoading={isSubmitting} disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </form>
    </Form>
  );
}
