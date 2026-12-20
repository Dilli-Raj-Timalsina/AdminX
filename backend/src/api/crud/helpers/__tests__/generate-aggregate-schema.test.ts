import { describe, expect, it } from "vitest";

import { ProductEntity } from "../../__tests__/fixtures";
import { generateAggregateInputSchema, generateAggregateQuerySchema } from "../generate-aggregate-schema";
import { generateListQuerySchema } from "../generate-crud-schema";

const issues = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) =>
  result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) ?? [];

describe("generateAggregateQuerySchema", () => {
  const schema = generateAggregateQuerySchema(ProductEntity);

  it("parses groups, functions, sort, limit and filters from the query string", () => {
    const query = {
      groupBy: "launched_at:month, status",
      sum: "stock,price",
      max: "launched_at",
      sort: "-count,status",
      limit: "10",
      stock: { gte: "1" },
    };
    expect(schema.parse(query)).toEqual({
      stock: { gte: 1 },
      groupBy: [{ column: "launched_at", interval: "month" }, { column: "status" }],
      sum: ["stock", "price"],
      max: ["launched_at"],
      sort: [{ by: "count", descending: true }, { by: "status" }],
      limit: 10,
    });
  });

  it("returns 100 groups by default, and 1000 at most", () => {
    expect(schema.parse({}).limit).toBe(100);
    expect(schema.safeParse({ limit: "1001" }).success).toBe(false);
  });

  it.each([
    [
      { groupBy: "metadata" },
      'groupBy.0: Can\'t group by "metadata". Columns: id, name, sku, warehouse, status, stock, price, is_active, launched_at',
    ],
    [{ groupBy: "status:month" }, "groupBy.0: Only date columns can be grouped by month. Date columns: launched_at"],
    [{ groupBy: "launched_at:hour" }, 'groupBy.0: Unknown interval "hour". Intervals: year, quarter, month, week, day'],
    [{ groupBy: "status,status" }, "groupBy.1: Group by status once"],
    [{ sum: "name" }, "sum.0: Invalid enum value. Expected 'stock' | 'price', received 'name'"],
    [
      { sort: "-sum.name" },
      'sort: Can\'t sort by "sum.name". Sort by count, a grouped column, or a function of a column such as sum.price',
    ],
    [
      { sort: "status" },
      "sort.0: Can't sort by status, which isn't grouped. Sort by count, a column in groupBy, or a function of a column such as sum.price",
    ],
    [{ page: "2" }, ": Unrecognized key(s) in object: 'page'"],
  ])("refuses %o, saying what would work", (query, reason) => {
    expect(issues(schema.safeParse(query))).toEqual([reason]);
  });

  it("can't filter a column named like an aggregate parameter, which the list endpoint can", () => {
    const withMax = {
      ...ProductEntity,
      fields: [
        ...ProductEntity.fields,
        {
          key: "max",
          dbConfig: { columnName: "max", type: "integer" as const },
          inputOptions: { type: "number" as const, label: "Max" },
        },
      ],
    };
    expect(generateListQuerySchema(withMax).parse({ max: "3" })).toMatchObject({ max: { eq: 3 } });
    expect(issues(generateAggregateQuerySchema(withMax).safeParse({ max: "3" }))).toEqual([
      "max.0: Invalid enum value. Expected 'stock' | 'price' | 'launched_at' | 'max', received '3'",
    ]);
  });
});

describe("generateAggregateInputSchema", () => {
  const schema = generateAggregateInputSchema(ProductEntity);

  it("takes the aggregate's arguments as JSON, with where for the filters", () => {
    const input = {
      where: { status: "live" },
      groupBy: [{ column: "launched_at", interval: "year" }],
      avg: ["price"],
      sort: [{ by: "avg.price", descending: true }],
    };
    expect(schema.parse(input)).toEqual({
      where: { status: { eq: "live" } },
      groupBy: [{ column: "launched_at", interval: "year" }],
      avg: ["price"],
      sort: [{ by: "avg.price", descending: true }],
      limit: 100,
    });
  });

  it("checks intervals and sort keys as the query string does", () => {
    expect(issues(schema.safeParse({ groupBy: [{ column: "status", interval: "month" }] }))).toEqual([
      "groupBy.0: Only date columns can be grouped by month. Date columns: launched_at",
    ]);
    expect(schema.safeParse({ sort: [{ by: "sku" }] }).success).toBe(false);
    expect(schema.safeParse({ min: ["name"] }).success).toBe(false);
  });
});
