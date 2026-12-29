import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useConfig } from "@/lib/config";
import {
  COLUMN_TYPE_LABELS,
  type EntityDraft,
  INPUT_TYPE_LABELS,
  ON_DELETE_LABELS,
  THIS_ENTITY,
  checkDraft,
  entityCode,
  inputTypeFor,
  inputTypesFor,
  referTo,
  referToNothing,
} from "@/lib/entity-draft";
import type { IDbColumnType, IEntityField, OnDelete } from "adminxjs/entities";
import { Code, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

const COLUMN_TYPES = Object.keys(COLUMN_TYPE_LABELS) as IDbColumnType[];

/** How to write a default, for the types where it isn't clear. */
const DEFAULT_PLACEHOLDERS: Partial<Record<IDbColumnType, string>> = {
  boolean: "None, or true or false",
  date: "None, or a date like 2025-01-31",
  timestamp: "None, or a time like 2025-01-31T09:30",
  timestamptz: "None, or a time like 2025-01-31T09:30Z",
  jsonb: "None, or JSON",
};

/** Select items can't have an empty value, so the choice to refer to nothing uses this one. */
const NOTHING = "(nothing)";

/** A tab's name, in red with the number of problems on it once the draft has been checked. */
const tabLabel = (name: string, problems: number) =>
  problems ? <span className="text-red-500 dark:text-red-400">{`${name} (${problems})`}</span> : name;

export default function EntityGeneratorForm() {
  const { entities } = useConfig();
  const [entity, setEntity] = useState<EntityDraft>({
    key: "",
    dbConfig: {
      tableName: "",
      indexes: [],
    },
    display: {
      singularName: "",
      pluralName: "",
      description: "",
    },
    fields: [],
  });

  const [showPreview, setShowPreview] = useState(false);
  // Problems show once the user first tries to copy the code, and then follow every change.
  const [showProblems, setShowProblems] = useState(false);
  const check = useMemo(() => checkDraft(entity, entities), [entity, entities]);
  const errors = showProblems ? check.errors : {};
  const general = showProblems ? check.general : [];
  const problemsOn = (prefix: string) => Object.keys(errors).filter((id) => id.startsWith(prefix)).length;
  const basicProblems = ["key", "tableName", "singularName", "pluralName"].filter((id) => id in errors).length;

  const addField = () => {
    const newField: IEntityField<IDbColumnType> = {
      key: "",
      dbConfig: {
        columnName: "",
        type: "varchar",
      },
      inputOptions: {
        type: "text",
        label: "",
      },
    };

    setEntity({
      ...entity,
      fields: [...(entity.fields || []), newField],
    });
  };

  const updateField = (index: number, field: IEntityField<IDbColumnType>) => {
    const fields = [...(entity.fields || [])];
    fields[index] = field;
    setEntity({
      ...entity,
      fields,
    });
  };

  const updateReference = (index: number, field: IEntityField<IDbColumnType>, key: string) => {
    if (key === NOTHING) return updateField(index, referToNothing(field));
    const target = key === THIS_ENTITY ? entity : entities.find((other) => other.key === key);
    if (target) updateField(index, referTo(field, key, target));
  };

  const removeField = (index: number) => {
    const fields = [...(entity.fields || [])];
    fields.splice(index, 1);
    setEntity({
      ...entity,
      fields,
    });
  };

  const handleCopyCode = () => {
    setShowProblems(true);
    if (!check.ok) {
      const count = Object.keys(check.errors).length + check.general.length;
      toast.error(`Fix the ${count === 1 ? "problem" : `${count} problems`} marked in red first`, {
        position: "bottom-right",
        duration: 5000,
        className: "text-red-500 dark:text-red-400",
      });
      return;
    }

    const code = entityCode(entity);
    navigator.clipboard.writeText(code);
    toast.success("Copied. Save it in a file and add it to the entities array of adminx.config.ts.", {
      position: "bottom-right",
      duration: 5000,
      className: "text-blue-500 dark:text-blue-400",
    });
  };

  const handleAddSelectOption = (fieldIndex: number) => {
    const field = entity.fields?.[fieldIndex];
    if (!field) return;

    const updatedField = {
      ...field,
      inputOptions: {
        ...field.inputOptions,
        selectOptions: [...(field.inputOptions.selectOptions || []), { label: "", value: "" }],
      },
    };

    updateField(fieldIndex, updatedField as IEntityField<IDbColumnType>);
  };

  const handleUpdateSelectOption = (fieldIndex: number, optionIndex: number, key: "label" | "value", value: string) => {
    const field = entity.fields?.[fieldIndex];
    if (!field || !field.inputOptions.selectOptions) return;

    const updatedOptions = [...field.inputOptions.selectOptions];
    updatedOptions[optionIndex] = {
      ...updatedOptions[optionIndex],
      [key]: value,
    };

    const updatedField = {
      ...field,
      inputOptions: {
        ...field.inputOptions,
        selectOptions: updatedOptions,
      },
    };

    updateField(fieldIndex, updatedField as IEntityField<IDbColumnType>);
  };

  const handleRemoveSelectOption = (fieldIndex: number, optionIndex: number) => {
    const field = entity.fields?.[fieldIndex];
    if (!field || !field.inputOptions.selectOptions) return;

    const updatedOptions = [...field.inputOptions.selectOptions];
    updatedOptions.splice(optionIndex, 1);

    const updatedField = {
      ...field,
      inputOptions: {
        ...field.inputOptions,
        selectOptions: updatedOptions,
      },
    };

    updateField(fieldIndex, updatedField as IEntityField<IDbColumnType>);
  };

  return (
    <Card className="w-full max-w-4xl mx-auto mt-10">
      <CardHeader>
        <CardTitle>Entity Definition Generator</CardTitle>
        <CardDescription>Create a new entity definition with fields and relations</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="basic" className="w-full">
          <TabsList className="mb-4">
            <TabsTrigger value="basic">{tabLabel("Basic Info", basicProblems)}</TabsTrigger>
            <TabsTrigger value="fields">{tabLabel("Fields", problemsOn("field-"))}</TabsTrigger>
            {showPreview && <TabsTrigger value="preview">Preview</TabsTrigger>}
          </TabsList>

          <TabsContent value="basic">
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="key" className="text-right">
                  Entity Key <span className="text-red-500 dark:text-red-400">*</span>
                </Label>
                <div className="col-span-3">
                  <Input
                    id="key"
                    value={entity.key}
                    onChange={(e) => setEntity({ ...entity, key: e.target.value })}
                    className={errors.key ? "border-red-500" : ""}
                    placeholder="users"
                  />
                  {errors.key && <p className="text-red-500 dark:text-red-400 text-sm mt-1">{errors.key}</p>}
                </div>
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="tableName" className="text-right">
                  Table Name <span className="text-red-500 dark:text-red-400">*</span>
                </Label>
                <div className="col-span-3">
                  <Input
                    id="tableName"
                    value={entity.dbConfig?.tableName}
                    onChange={(e) =>
                      setEntity({
                        ...entity,
                        dbConfig: {
                          ...entity.dbConfig,
                          tableName: e.target.value,
                        },
                      })
                    }
                    className={errors.tableName ? "border-red-500" : ""}
                    placeholder="users"
                  />
                  {errors.tableName && (
                    <p className="text-red-500 dark:text-red-400 text-sm mt-1">{errors.tableName}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="singularName" className="text-right">
                  Singular Name <span className="text-red-500 dark:text-red-400">*</span>
                </Label>
                <div className="col-span-3">
                  <Input
                    id="singularName"
                    value={entity.display?.singularName}
                    onChange={(e) =>
                      setEntity({
                        ...entity,
                        display: {
                          ...entity.display,
                          singularName: e.target.value,
                          pluralName: entity.display?.pluralName || "",
                          description: entity.display?.description || "",
                        },
                      })
                    }
                    className={errors.singularName ? "border-red-500" : ""}
                    placeholder="User"
                  />
                  {errors.singularName && (
                    <p className="text-red-500 dark:text-red-400 text-sm mt-1">{errors.singularName}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="pluralName" className="text-right">
                  Plural Name <span className="text-red-500 dark:text-red-400">*</span>
                </Label>
                <div className="col-span-3">
                  <Input
                    id="pluralName"
                    value={entity.display?.pluralName}
                    onChange={(e) =>
                      setEntity({
                        ...entity,
                        display: {
                          ...entity.display,
                          pluralName: e.target.value,
                          singularName: entity.display?.singularName || "",
                          description: entity.display?.description || "",
                        },
                      })
                    }
                    className={errors.pluralName ? "border-red-500" : ""}
                    placeholder="Users"
                  />
                  {errors.pluralName && (
                    <p className="text-red-500 dark:text-red-400 text-sm mt-1">{errors.pluralName}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 items-center gap-4">
                <Label htmlFor="description" className="text-right">
                  Description
                </Label>
                <Textarea
                  id="description"
                  value={entity.display?.description || ""}
                  onChange={(e) =>
                    setEntity({
                      ...entity,
                      display: {
                        ...entity.display,
                        description: e.target.value,
                        singularName: entity.display?.singularName || "",
                        pluralName: entity.display?.pluralName || "",
                      },
                    })
                  }
                  className="col-span-3"
                  placeholder="System users"
                />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="fields">
            <div className="space-y-6">
              <p className="text-sm text-muted-foreground">
                AdminX adds an <code>id</code> primary key, a UUID that Postgres generates, unless you add a field with
                the key <code>id</code>.
              </p>
              {entity.fields?.map((field, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: items have no id while they are edited.
                <Card key={index} className="p-4">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="text-lg font-medium">Field #{index + 1}</h3>
                    <Button variant="destructive" size="sm" onClick={() => removeField(index)}>
                      <Trash2 className="h-4 w-4 mr-1" /> Remove
                    </Button>
                  </div>

                  <div className="grid gap-4">
                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-key`} className="text-right">
                        Field Key <span className="text-red-500 dark:text-red-400">*</span>
                      </Label>
                      <div className="col-span-3">
                        <Input
                          id={`field-${index}-key`}
                          value={field.key}
                          onChange={(e) => {
                            const updatedField = {
                              ...field,
                              key: e.target.value,
                            };
                            updateField(index, updatedField);
                          }}
                          className={errors[`field-${index}-key`] ? "border-red-500" : ""}
                          placeholder="name"
                        />
                        {errors[`field-${index}-key`] && (
                          <p className="text-red-500 dark:text-red-400 text-sm mt-1">{errors[`field-${index}-key`]}</p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-columnName`} className="text-right">
                        Column Name <span className="text-red-500 dark:text-red-400">*</span>
                      </Label>
                      <div className="col-span-3">
                        <Input
                          id={`field-${index}-columnName`}
                          value={field.dbConfig.columnName}
                          onChange={(e) => {
                            const updatedField = {
                              ...field,
                              dbConfig: {
                                ...field.dbConfig,
                                columnName: e.target.value,
                              },
                            };
                            updateField(index, updatedField);
                          }}
                          className={errors[`field-${index}-columnName`] ? "border-red-500" : ""}
                          placeholder="name"
                        />
                        {errors[`field-${index}-columnName`] && (
                          <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                            {errors[`field-${index}-columnName`]}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-references`} className="text-right">
                        Refers To
                      </Label>
                      <Select
                        value={field.dbConfig.references ?? NOTHING}
                        onValueChange={(key) => updateReference(index, field, key)}
                      >
                        <div className="col-span-3">
                          <SelectTrigger
                            id={`field-${index}-references`}
                            className={errors[`field-${index}-references`] ? "border-red-500" : ""}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          {errors[`field-${index}-references`] && (
                            <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                              {errors[`field-${index}-references`]}
                            </p>
                          )}
                        </div>
                        <SelectContent>
                          <SelectItem value={NOTHING}>Nothing: it holds a value of its own</SelectItem>
                          {entities.map((other) => (
                            <SelectItem key={other.key} value={other.key}>
                              {other.display.pluralName}
                            </SelectItem>
                          ))}
                          <SelectItem value={THIS_ENTITY}>This entity</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {field.dbConfig.references && (
                      <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor={`field-${index}-onDelete`} className="text-right">
                          When That&apos;s Deleted
                        </Label>
                        <Select
                          value={field.dbConfig.onDelete ?? "restrict"}
                          onValueChange={(value) => {
                            const onDelete = value as OnDelete;
                            // Only a field that can be empty can be emptied.
                            const nullable = onDelete === "set-null" || field.dbConfig.nullable;
                            updateField(index, { ...field, dbConfig: { ...field.dbConfig, onDelete, nullable } });
                          }}
                        >
                          <div className="col-span-3">
                            <SelectTrigger
                              id={`field-${index}-onDelete`}
                              className={errors[`field-${index}-onDelete`] ? "border-red-500" : ""}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            {errors[`field-${index}-onDelete`] && (
                              <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                                {errors[`field-${index}-onDelete`]}
                              </p>
                            )}
                          </div>
                          <SelectContent>
                            {Object.entries(ON_DELETE_LABELS).map(([value, label]) => (
                              <SelectItem key={value} value={value}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-type`} className="text-right">
                        DB Type <span className="text-red-500 dark:text-red-400">*</span>
                      </Label>
                      <Select
                        value={field.dbConfig.type}
                        onValueChange={(value) => {
                          const type = value as IDbColumnType;
                          // The input follows the column type, so the pair is always one AdminX can save.
                          const updatedField = {
                            ...field,
                            dbConfig: { ...field.dbConfig, type },
                            inputOptions: { ...field.inputOptions, type: inputTypeFor(field, type) },
                          } as IEntityField<IDbColumnType>;
                          updateField(index, updatedField);
                        }}
                      >
                        <div className="col-span-3">
                          <SelectTrigger
                            id={`field-${index}-type`}
                            className={errors[`field-${index}-type`] ? "border-red-500" : ""}
                          >
                            <SelectValue placeholder="Select DB Type" />
                          </SelectTrigger>
                          {errors[`field-${index}-type`] && (
                            <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                              {errors[`field-${index}-type`]}
                            </p>
                          )}
                        </div>
                        <SelectContent>
                          {COLUMN_TYPES.map((type) => (
                            <SelectItem key={type} value={type}>
                              {COLUMN_TYPE_LABELS[type]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-inputType`} className="text-right">
                        Input Type <span className="text-red-500 dark:text-red-400">*</span>
                      </Label>
                      <Select
                        value={field.inputOptions.type as string}
                        onValueChange={(value) => {
                          const updatedField = {
                            ...field,
                            inputOptions: {
                              ...field.inputOptions,
                              type: value as any,
                              // Initialize selectOptions if type is select
                              ...(value === "select" || value === "multi-select"
                                ? {
                                    selectOptions: field.inputOptions.selectOptions || [],
                                  }
                                : {}),
                            },
                          };
                          updateField(index, updatedField);
                        }}
                      >
                        <div className="col-span-3">
                          <SelectTrigger
                            id={`field-${index}-inputType`}
                            className={errors[`field-${index}-inputType`] ? "border-red-500" : ""}
                          >
                            <SelectValue placeholder="Select Input Type" />
                          </SelectTrigger>
                          {errors[`field-${index}-inputType`] && (
                            <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                              {errors[`field-${index}-inputType`]}
                            </p>
                          )}
                        </div>
                        <SelectContent>
                          {/* Only the inputs that can edit the column type. */}
                          {inputTypesFor(field).map((type) => (
                            <SelectItem key={type} value={type}>
                              {field.dbConfig.references && type === "select"
                                ? "Record picker"
                                : INPUT_TYPE_LABELS[type]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-label`} className="text-right">
                        Input Label <span className="text-red-500 dark:text-red-400">*</span>
                      </Label>
                      <div className="col-span-3">
                        <Input
                          id={`field-${index}-label`}
                          value={field.inputOptions.label}
                          onChange={(e) => {
                            const updatedField = {
                              ...field,
                              inputOptions: {
                                ...field.inputOptions,
                                label: e.target.value,
                              },
                            };
                            updateField(index, updatedField);
                          }}
                          className={errors[`field-${index}-label`] ? "border-red-500" : ""}
                          placeholder="Name"
                        />
                        {errors[`field-${index}-label`] && (
                          <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                            {errors[`field-${index}-label`]}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-4 items-center gap-4">
                      <Label htmlFor={`field-${index}-placeholder`} className="text-right">
                        Placeholder
                      </Label>
                      <Input
                        id={`field-${index}-placeholder`}
                        value={field.inputOptions.placeholder || ""}
                        onChange={(e) => {
                          const updatedField = {
                            ...field,
                            inputOptions: {
                              ...field.inputOptions,
                              placeholder: e.target.value,
                            },
                          };
                          updateField(index, updatedField);
                        }}
                        className="col-span-3"
                        placeholder="Enter name..."
                      />
                    </div>

                    {/* A record can't be the default, because the definition doesn't know its id. */}
                    {!field.dbConfig.references && (
                      <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor={`field-${index}-default`} className="text-right">
                          Default
                        </Label>
                        <div className="col-span-3">
                          <Input
                            id={`field-${index}-default`}
                            // The draft keeps what was typed, and the code gets it as a value of the column's type.
                            value={String(field.dbConfig.default ?? "")}
                            onChange={(e) =>
                              updateField(index, {
                                ...field,
                                dbConfig: { ...field.dbConfig, default: e.target.value },
                              })
                            }
                            className={errors[`field-${index}-default`] ? "border-red-500" : ""}
                            placeholder={DEFAULT_PLACEHOLDERS[field.dbConfig.type] ?? "None"}
                          />
                          {errors[`field-${index}-default`] && (
                            <p className="text-red-500 dark:text-red-400 text-sm mt-1">
                              {errors[`field-${index}-default`]}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Select Options section - only shown for select/multi-select fields */}
                    {!field.dbConfig.references && ["select", "multi-select"].includes(field.inputOptions.type) && (
                      <div className="grid grid-cols-4 items-start gap-4 mt-2">
                        <Label className="text-right pt-2">
                          Select Options <span className="text-red-500 dark:text-red-400">*</span>
                        </Label>
                        <div className="col-span-3 space-y-2">
                          {errors[`field-${index}-selectOptions`] && (
                            <p className="text-red-500 dark:text-red-400 text-sm mb-2">
                              {errors[`field-${index}-selectOptions`]}
                            </p>
                          )}

                          {field.inputOptions.selectOptions?.map((option, optionIndex) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: items have no id while they are edited.
                            <div key={optionIndex} className="flex items-center space-x-2">
                              <Input
                                placeholder="Label"
                                value={option.label}
                                onChange={(e) => handleUpdateSelectOption(index, optionIndex, "label", e.target.value)}
                                className="flex-1"
                              />
                              <Input
                                placeholder="Value"
                                value={option.value}
                                onChange={(e) => handleUpdateSelectOption(index, optionIndex, "value", e.target.value)}
                                className="flex-1"
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemoveSelectOption(index, optionIndex)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}

                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleAddSelectOption(index)}
                            className="w-full mt-2"
                          >
                            <Plus className="h-4 w-4 mr-2" /> Add Option
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-4 items-center gap-4">
                      <div className="text-right">Options</div>
                      <div className="col-span-3 space-y-2">
                        <div className="flex items-center space-x-2">
                          <Checkbox
                            id={`field-${index}-required`}
                            checked={field.inputOptions.required || false}
                            onCheckedChange={(checked) => {
                              const updatedField = {
                                ...field,
                                inputOptions: {
                                  ...field.inputOptions,
                                  required: !!checked,
                                },
                              };
                              updateField(index, updatedField);
                            }}
                          />
                          <Label htmlFor={`field-${index}-required`}>Required</Label>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Checkbox
                            id={`field-${index}-nullable`}
                            checked={field.dbConfig.nullable || false}
                            onCheckedChange={(checked) => {
                              const updatedField = {
                                ...field,
                                dbConfig: {
                                  ...field.dbConfig,
                                  nullable: !!checked,
                                },
                              };
                              updateField(index, updatedField);
                            }}
                          />
                          <Label htmlFor={`field-${index}-nullable`}>Can Be Empty</Label>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Checkbox
                            id={`field-${index}-readOnly`}
                            checked={field.inputOptions.readOnly || false}
                            onCheckedChange={(checked) => {
                              const updatedField = {
                                ...field,
                                inputOptions: {
                                  ...field.inputOptions,
                                  readOnly: !!checked,
                                },
                              };
                              updateField(index, updatedField);
                            }}
                          />
                          <Label htmlFor={`field-${index}-readOnly`}>Read Only</Label>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Checkbox
                            id={`field-${index}-unique`}
                            checked={field.dbConfig.unique || false}
                            onCheckedChange={(checked) => {
                              const updatedField = {
                                ...field,
                                dbConfig: {
                                  ...field.dbConfig,
                                  unique: !!checked,
                                },
                              };
                              updateField(index, updatedField);
                            }}
                          />
                          <Label htmlFor={`field-${index}-unique`}>Unique</Label>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Checkbox
                            id={`field-${index}-indexed`}
                            checked={field.dbConfig.indexed || false}
                            onCheckedChange={(checked) => {
                              const updatedField = {
                                ...field,
                                dbConfig: {
                                  ...field.dbConfig,
                                  indexed: !!checked,
                                },
                              };
                              updateField(index, updatedField);
                            }}
                          />
                          <Label htmlFor={`field-${index}-indexed`}>Indexed</Label>
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
              ))}

              <Button variant="outline" className="w-full" onClick={addField}>
                <Plus className="h-4 w-4 mr-2" /> Add Field
              </Button>
            </div>
          </TabsContent>

          {showPreview && (
            <TabsContent value="preview">
              <div className="bg-slate-100 dark:bg-slate-900 rounded-md p-4">
                <pre className="text-sm overflow-auto whitespace-pre-wrap">{entityCode(entity)}</pre>
              </div>
            </TabsContent>
          )}
        </Tabs>
        {general.length > 0 && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-700 dark:text-red-300"
          >
            <p className="font-medium">AdminX would refuse this entity:</p>
            <ul className="list-disc pl-5">
              {general.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <CardFooter className="flex justify-between">
        <Button variant="outline" onClick={() => setShowPreview(!showPreview)}>
          <Code className="h-4 w-4 mr-2" /> {showPreview ? "Hide Preview" : "Show Preview"}
        </Button>
        <Button onClick={handleCopyCode}>Generate & Copy Code</Button>
      </CardFooter>
    </Card>
  );
}
