export type IDbColumnType =
  | "boolean"
  | "char"
  | "varchar"
  | "text"
  | "smallint"
  | "integer"
  | "float"
  | "date"
  | "timestamp"
  | "timestamptz"
  | "jsonb"
  | "uuid";

type IEntityInputFieldType<ColType extends IDbColumnType> = ColType extends "boolean"
  ? "checkbox"
  : ColType extends "char" | "varchar"
    ? "text"
    : ColType extends "text"
      ? "textarea"
      : ColType extends "smallint" | "integer" | "float"
        ? "number"
        : ColType extends "date" | "timestamp" | "timestamptz"
          ? "date"
          : ColType extends "jsonb"
            ? "json"
            : ColType extends "uuid"
              ? "uuid"
              : never;

/** What happens to a record when the one it refers to is deleted. */
export type OnDelete = "restrict" | "cascade" | "set-null";

export interface IEntityField<
  ColType extends IDbColumnType,
  InputType extends IEntityInputFieldType<ColType> = IEntityInputFieldType<ColType>,
  OtherInputType = "select" | "multi-select" | InputType,
> {
  key: string;

  // How this field is stored in the DB
  dbConfig: {
    columnName: string;
    type: ColType;
    nullable?: boolean;
    unique?: boolean;
    indexed?: boolean;
    /**
     * The value that a new record has when nobody gives one, as JSON: "todo", 0, false or ["new"]. The field is then
     * optional on create. It's one value for every record, and it has to follow the field's own options and rules.
     */
    default?: unknown;
    /**
     * The key of another entity, or of this one, when the column holds the id of one of its records: "users" for the
     * author of a post. Postgres then refuses ids that no record has. The type is that of the other entity's id, which
     * is uuid unless it has its own. The column gets an index, unless `indexed` is false.
     */
    references?: string;
    /**
     * What happens to this record when the one it refers to is deleted. "restrict", the default, refuses to delete that
     * one. "cascade" deletes this record too. "set-null" empties this column, which has to be nullable.
     */
    onDelete?: OnDelete;
    /**
     * The database fills this column with the current time, and clients can't set it: "create" when the
     * row is inserted, "update" on insert and on every update. Needs a date or time column type.
     * `dbConfig.timestamps` on the entity adds both kinds for you.
     */
    autoTimestamp?: "create" | "update";
  };

  // How input for this field is shown in the Admin Client
  inputOptions: {
    type: OtherInputType;
    placeholder?: string;
    label: string;
    helpText?: string;
    readOnly?: boolean;
    required?: boolean;
    hidden?: boolean;

    selectOptions?: OtherInputType extends "select" | "multi-select"
      ? Readonly<Array<{ label: string; value: string }>>
      : never;
  };

  // Checked and applied by the server on every create and update, from the REST API, the MCP tools and the admin panel
  // alike: trim, then the rules, then validate, then transform. Everything but the functions works in JSON too.
  saveOptions?: {
    /** Remove spaces at the start and end of text, before the other rules see it. */
    trim?: boolean;
    /** The lowest value a number column takes. */
    min?: number;
    /** The highest value a number column takes. */
    max?: number;
    /** The fewest characters a text column takes. */
    minLength?: number;
    /** The most characters a text column takes. */
    maxLength?: number;
    /**
     * A regular expression that a text column's values must match, as text: "^[A-Z]{3}-\\d+$". It matches anywhere in
     * the value unless it starts with ^ and ends with $.
     */
    pattern?: string;
    /** What to tell someone whose value doesn't match `pattern`, such as "Use a code like ABC-123". */
    patternMessage?: string;
    /** What a text column's values must be: an email address, or an http or https URL. */
    format?: "email" | "url";
    /** Any other check. Return `{ error }` to refuse the value. */
    validate?: (value: any) => { error: string } | undefined;
    /** Change the value before it's stored. */
    transform?: (value: any) => any;
  };

  displayOptions?: {
    /**
     * @deprecated The admin panel receives entity definitions as JSON, so functions in them can't run there, and it
     * shows values as stored. This option is ignored and will be removed.
     */
    format?: (value: any) => any;
  };
}

export interface IEntity {
  key: string;

  // How this entity is stored in the DB
  dbConfig: {
    tableName: string;

    indexes?: Array<{
      fields: Array<string>;
      unique: boolean;
    }>;

    /** Add created_at and updated_at columns, which record when each row was created and last changed. */
    timestamps?: boolean;
  };

  // How this entity is shown in the Admin Client
  display: {
    singularName: string;
    pluralName: string;
    description?: string;
    /**
     * The keys of the fields that name a record, such as ["firstName", "lastName"]. The admin panel shows them where
     * another record refers to this one. Default: name, title or fullName, or firstName and lastName, or else the first
     * text field.
     */
    titleFields?: string[];
  };

  fields: Array<IEntityField<IDbColumnType>>;

  /**
   * @deprecated This never did anything, and now has to be empty. A field with `dbConfig.references` refers to another
   * entity.
   */
  relations?: [];
}

type Field = IEntityField<IDbColumnType>;

/**
 * A field as you write it. `defineEntity` fills in what's left out: the column name (the key in snake_case), the
 * label (the key in words) and the input type (from the column type, or a select when there are `selectOptions` or the
 * field `references` another entity). A field that refers to another entity is `indexed` unless it says it isn't.
 */
export type FieldDefinition = Omit<Field, "dbConfig" | "inputOptions"> & {
  dbConfig: Omit<Field["dbConfig"], "columnName"> & { columnName?: string };
  inputOptions?: Partial<Field["inputOptions"]>;
};

/**
 * An entity as you write it, in TypeScript or in a JSON file. `defineEntity` fills in what's left out: the table name
 * (the key in snake_case), the display names (from the key), an `id` uuid primary key when no field has the key "id",
 * and the field defaults described on `FieldDefinition`. A complete `IEntity` is a valid definition too.
 */
export type EntityDefinition = Omit<IEntity, "dbConfig" | "display" | "fields"> & {
  /** Where a JSON file's editor finds this format's JSON Schema. AdminX ignores it. */
  $schema?: string;
  dbConfig?: Omit<IEntity["dbConfig"], "tableName" | "indexes"> & {
    tableName?: string;
    indexes?: Array<{ fields: string[]; unique?: boolean }>;
  };
  display?: Partial<IEntity["display"]>;
  fields: FieldDefinition[];
};
