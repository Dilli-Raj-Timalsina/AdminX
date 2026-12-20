import { defineEntity } from "adminxjs";

/**
 * A products table, with list, get, create, update and delete endpoints at /api/products.
 * Every option: https://github.com/Dilli-Raj-Timalsina/AdminX/blob/main/docs/entities.md
 */
export const products = defineEntity({
  key: "products",
  dbConfig: { timestamps: true }, // adds created_at and updated_at
  display: { description: "Things for sale" },
  fields: [
    // An "id" uuid primary key is added for you.
    {
      key: "name",
      dbConfig: { type: "varchar", unique: true },
      inputOptions: { required: true, placeholder: "Standing desk" },
      saveOptions: { trim: true },
    },
    {
      key: "description",
      dbConfig: { type: "text", nullable: true },
    },
    {
      key: "price",
      dbConfig: { type: "float" },
      saveOptions: { validate: (price) => (price < 0 ? { error: "Price can't be negative" } : undefined) },
    },
    {
      key: "category",
      dbConfig: { type: "varchar", indexed: true },
      inputOptions: {
        selectOptions: [
          { label: "Furniture", value: "furniture" },
          { label: "Lighting", value: "lighting" },
          { label: "Accessories", value: "accessories" },
        ],
      },
    },
    {
      key: "inStock",
      dbConfig: { type: "boolean" },
      inputOptions: { label: "In stock" },
    },
  ],
});
