import {
  type ColumnDef,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
} from "@tanstack/react-table";

/**
 * The parts of TanStack Table the panel uses; the rest stay out of the build. The API sorts and cuts the pages, so
 * there are no row models here.
 */
export const features = tableFeatures({ columnVisibilityFeature, rowPaginationFeature, rowSortingFeature });

/** A record, by column name. */
export type Row = Record<string, any>;

export type EntityColumn = ColumnDef<typeof features, Row>;
