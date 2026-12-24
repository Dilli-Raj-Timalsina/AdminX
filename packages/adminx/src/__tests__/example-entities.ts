// The example entities of the playground app, which the route and MCP tests serve.
import type { IEntity } from "@/entities";

export const UserEntity: IEntity = {
  key: "users",

  dbConfig: {
    tableName: "users",
    indexes: [],
  },

  display: {
    singularName: "User",
    pluralName: "Users",
    description: "System users",
  },

  fields: [
    {
      key: "id",
      dbConfig: {
        columnName: "id",
        type: "uuid",
        unique: true,
        indexed: true,
      },
      inputOptions: {
        type: "text",
        label: "ID",
        readOnly: true,
      },
    },
    {
      key: "name",
      dbConfig: {
        columnName: "name",
        type: "varchar",
      },
      inputOptions: {
        type: "text",
        label: "Name",
        placeholder: "Enter full name",
        required: true,
      },
      saveOptions: {
        trim: true,
        validate: (v) => {
          if (v.length < 2) return { error: "Name too short" };
        },
      },
    },
    {
      key: "role",
      dbConfig: {
        columnName: "role",
        type: "varchar",
      },
      inputOptions: {
        type: "select",
        label: "Role",
        required: true,
        selectOptions: [
          { label: "Admin", value: "admin" },
          { label: "User", value: "user" },
          { label: "Guest", value: "guest" },
        ],
      },
    },
    {
      key: "email",
      dbConfig: {
        columnName: "email",
        type: "varchar",
        unique: true,
      },
      inputOptions: {
        type: "text",
        label: "Email",
        required: true,
      },
      saveOptions: {
        validate: (v) => {
          if (!v.includes("@")) return { error: "Invalid email" };
        },
      },
    },
    {
      key: "isActive",
      dbConfig: {
        columnName: "is_active",
        type: "boolean",
      },
      inputOptions: {
        type: "checkbox",
        label: "Active Status",
      },
    },
  ],
};

export const PostEntity: IEntity = {
  key: "posts",

  dbConfig: {
    tableName: "posts",
    indexes: [],
  },

  display: {
    singularName: "Post",
    pluralName: "Posts",
    description: "User posts",
  },

  fields: [
    {
      key: "id",
      dbConfig: {
        columnName: "id",
        type: "uuid",
        unique: true,
        indexed: true,
      },
      inputOptions: {
        type: "text",
        label: "ID",
        readOnly: true,
      },
    },
    {
      key: "title",
      dbConfig: {
        columnName: "title",
        type: "varchar",
      },
      inputOptions: {
        type: "text",
        label: "Title",
        placeholder: "Enter post title",
        required: true,
      },
      saveOptions: {
        trim: true,
        validate: (v) => {
          if (v.length < 5) return { error: "Title too short" };
        },
      },
    },
    {
      key: "content",
      dbConfig: {
        columnName: "content",
        type: "text",
      },
      inputOptions: {
        type: "textarea",
        label: "Content",
        placeholder: "Enter post content",
        required: true,
      },
    },
    {
      key: "authorId",
      dbConfig: {
        columnName: "author_id",
        type: "uuid",
        nullable: true,
        indexed: true,
        references: "users",
        onDelete: "cascade",
      },
      inputOptions: {
        type: "select",
        label: "Author",
        helpText: "Deleting the user deletes their posts too.",
      },
    },
    {
      key: "isPublished",
      dbConfig: {
        columnName: "is_published",
        type: "boolean",
      },
      inputOptions: {
        type: "checkbox",
        label: "Published Status",
      },
    },
  ],
};

export const InsightEntity: IEntity = {
  key: "insights",

  dbConfig: {
    tableName: "insights",
    indexes: [],
  },

  display: {
    singularName: "Insight",
    pluralName: "Insights",
    description: "Insights generated from data analysis",
  },

  fields: [
    {
      key: "id",
      dbConfig: {
        columnName: "id",
        type: "uuid",
        unique: true,
        indexed: true,
      },
      inputOptions: {
        type: "text",
        label: "ID",
        readOnly: true,
      },
    },
    {
      key: "title",
      dbConfig: {
        columnName: "title",
        type: "varchar",
      },
      inputOptions: {
        type: "text",
        label: "Title",
        placeholder: "Enter insight title",
        required: true,
      },
      saveOptions: {
        trim: true,
        validate: (v) => {
          if (v.length < 5) return { error: "Title too short" };
        },
      },
    },
    {
      key: "description",
      dbConfig: {
        columnName: "description",
        type: "text",
      },
      inputOptions: {
        type: "textarea",
        label: "Description",
        placeholder: "Enter insight description",
        required: true,
      },
    },
    {
      key: "createdBy",
      dbConfig: {
        columnName: "created_by",
        type: "uuid",
        indexed: true,
        references: "users",
      },
      inputOptions: {
        type: "select",
        label: "Created by",
        helpText: "A user with insights can't be deleted.",
      },
    },
    {
      key: "isPublished",
      dbConfig: {
        columnName: "is_published",
        type: "boolean",
      },
      inputOptions: {
        type: "checkbox",
        label: "Published Status",
      },
    },
  ],
};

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
      dbConfig: { columnName: "in_print", type: "boolean" },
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

export const exampleEntities: IEntity[] = [UserEntity, PostEntity, InsightEntity, BookEntity];
