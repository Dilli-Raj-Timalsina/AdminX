import type { IEntity } from "adminxjs";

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
