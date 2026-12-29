import type { IEntity } from "adminxjs/entities";
import { useCallback, useMemo, useState } from "react";
import { useSearch } from "wouter/use-browser-location";

import { type ListState, listQuery, readListState } from "@/lib/list-state";

/** What to change in a list's state. A function, because what it changes can be newer than what's on the screen. */
export type ChangeListState = (changes: (current: ListState) => Partial<ListState>) => void;

/**
 * A list's state, which is what the page's URL says: a reload, a link and the Back button all show the same rows.
 * Changing it replaces the history entry, so that Back leaves the list instead of undoing one letter of a search.
 */
export const useListState = (entity: IEntity, entities: readonly IEntity[]): [ListState, ChangeListState] => {
  // Not wouter's own useSearch, which decodes the text once more: a search for "%41" would become one for "A".
  const query = useSearch();
  const [path] = useState(() => window.location.pathname);
  const state = useMemo(() => readListState(entity, entities, query), [entity, entities, query]);

  const change = useCallback<ChangeListState>(
    (changes) => {
      const { pathname, search } = window.location;
      // A response can arrive once another page is open, whose URL isn't the list's to change.
      if (pathname !== path) return;
      const current = readListState(entity, entities, search);
      const next = listQuery(entity, entities, { ...current, ...changes(current) });
      window.history.replaceState(window.history.state, "", `${pathname}${next && `?${next}`}`);
    },
    [entity, entities, path],
  );
  return [state, change];
};
