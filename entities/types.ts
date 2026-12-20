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

  saveOptions?: {
    validate?: (value: any) => { error: string } | undefined;
    trim?: boolean;
    transform?: (value: any) => any;
  };

  // How this field's value is displayed when viewing data in the Admin Client, by default, raw value is shown
  displayOptions?: {
    format?: (value: any) => any;
  };
}

// Relations aren't implemented yet (https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8).
export type IEntityRelationType =
  // a column with _id suffix is created in the source entity
  | "many-to-one"

  // similar to many-to-one, but with unique constraint on the column
  | "one-to-one"

  // a new table with mm_source_entity_key_target_entity_key is created
  | "many-to-many"

  // similar to many-to-many, but with unique constraint on the columns
  | "one-to-many";

export interface IEntityRelation {
  key: string;
  type: IEntityRelationType;
  targetEntityKey: string;
  targetFieldKey: string;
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
  };

  fields: Array<IEntityField<IDbColumnType>>;

  relations: Array<IEntityRelation>;
}
