import type { IEntity } from "adminxjs";

/** An example that uses every kind of input, so each one can be tried in the admin panel's forms and tables. */
export const BookEntity: IEntity = {
  key: "books",

  dbConfig: {
    tableName: "books",
    indexes: [],
    timestamps: true,
  },

  display: {
    singularName: "Book",
    pluralName: "Books",
    description: "A catalogue of books that uses every kind of field",
  },

  fields: [
    {
      key: "id",
      dbConfig: { columnName: "id", type: "uuid" },
      inputOptions: { type: "text", label: "ID", readOnly: true },
    },
    {
      key: "title",
      dbConfig: { columnName: "title", type: "varchar" },
      inputOptions: { type: "text", label: "Title", placeholder: "The Pragmatic Programmer", required: true },
      saveOptions: { trim: true },
    },
    {
      key: "isbn",
      dbConfig: { columnName: "isbn", type: "varchar", nullable: true, unique: true },
      inputOptions: { type: "text", label: "ISBN", placeholder: "978-0135957059", helpText: "No two books share one." },
      saveOptions: { trim: true },
    },
    {
      key: "summary",
      dbConfig: { columnName: "summary", type: "text", nullable: true },
      inputOptions: { type: "textarea", label: "Summary" },
    },
    {
      key: "genre",
      dbConfig: { columnName: "genre", type: "varchar", indexed: true },
      inputOptions: {
        type: "select",
        label: "Genre",
        placeholder: "Choose a genre",
        selectOptions: [
          { label: "Fiction", value: "fiction" },
          { label: "Non-fiction", value: "non_fiction" },
          { label: "Technology", value: "technology" },
          { label: "Science", value: "science" },
        ],
      },
    },
    {
      key: "formats",
      dbConfig: { columnName: "formats", type: "jsonb" },
      inputOptions: {
        type: "multi-select",
        label: "Formats",
        helpText: "Every format it's sold in.",
        selectOptions: [
          { label: "Hardcover", value: "hardcover" },
          { label: "Paperback", value: "paperback" },
          { label: "E-book", value: "ebook" },
          { label: "Audiobook", value: "audiobook" },
        ],
      },
    },
    {
      key: "price",
      dbConfig: { columnName: "price", type: "float" },
      inputOptions: { type: "number", label: "Price", placeholder: "39.99" },
      saveOptions: {
        validate: (value) => (value < 0 ? { error: "Price can't be negative" } : undefined),
      },
    },
    {
      key: "pages",
      dbConfig: { columnName: "pages", type: "integer", nullable: true },
      inputOptions: { type: "number", label: "Pages" },
      saveOptions: {
        validate: (value) => (value < 1 ? { error: "A book has at least one page" } : undefined),
      },
    },
    {
      key: "inPrint",
      dbConfig: { columnName: "in_print", type: "boolean", default: true },
      inputOptions: { type: "checkbox", label: "In print" },
    },
    {
      key: "publishedOn",
      dbConfig: { columnName: "published_on", type: "date", nullable: true },
      inputOptions: { type: "date", label: "Published on" },
    },
    {
      key: "details",
      dbConfig: { columnName: "details", type: "jsonb", nullable: true },
      inputOptions: { type: "json", label: "Details", helpText: 'Any JSON, such as {"edition": 2}.' },
    },
    {
      key: "authorId",
      dbConfig: {
        columnName: "author_id",
        type: "uuid",
        nullable: true,
        indexed: true,
        references: "users",
        onDelete: "set-null",
      },
      inputOptions: {
        type: "select",
        label: "Author",
        helpText: "The user who wrote it. The book stays when they're deleted.",
      },
    },
  ],
};
