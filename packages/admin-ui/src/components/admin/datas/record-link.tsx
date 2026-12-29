import type { IEntity } from "adminxjs/entities";
import { Link } from "wouter";

import { type Row, idOf, labelOf } from "@/lib/records";
import { recordHref } from "@/lib/utils";

/** The name of a record that another one refers to, as a link to its page. */
export function RecordLink({ entity, row }: { entity: IEntity; row: Row }) {
  return (
    <Link
      href={recordHref(entity.dbConfig.tableName, idOf(entity, row))}
      className="text-blue-700 dark:text-blue-400 hover:underline"
    >
      {labelOf(entity, row)}
    </Link>
  );
}
