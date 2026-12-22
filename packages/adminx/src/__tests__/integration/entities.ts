import { defineEntity } from "@/entities";

/** One column of each type, with a generated uuid id. */
export const WidgetEntity = defineEntity({
  key: "widgets",
  dbConfig: { timestamps: true, indexes: [{ fields: ["code", "batch"], unique: true }] },
  fields: [
    {
      key: "name",
      dbConfig: { type: "varchar", indexed: true },
      inputOptions: { required: true },
      saveOptions: { trim: true },
    },
    { key: "code", dbConfig: { type: "varchar", unique: true } },
    { key: "batch", dbConfig: { type: "integer" } },
    { key: "notes", dbConfig: { type: "text", nullable: true } },
    { key: "stock", dbConfig: { type: "integer" } },
    { key: "tiny", dbConfig: { type: "smallint", nullable: true } },
    { key: "price", dbConfig: { type: "float", nullable: true } },
    { key: "active", dbConfig: { type: "boolean" } },
    { key: "madeOn", dbConfig: { type: "date", nullable: true } },
    { key: "seenAt", dbConfig: { type: "timestamptz", nullable: true } },
    { key: "extra", dbConfig: { type: "jsonb", nullable: true } },
    {
      key: "kind",
      dbConfig: { type: "varchar", nullable: true },
      inputOptions: {
        selectOptions: [
          { label: "A", value: "a" },
          { label: "B", value: "b" },
        ],
      },
    },
    { key: "ref", dbConfig: { type: "uuid", nullable: true } },
  ],
});

/** An integer primary key that Postgres generates as an identity column. */
export const TicketEntity = defineEntity({
  key: "tickets",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "title", dbConfig: { type: "varchar" }, inputOptions: { required: true } },
  ],
});
