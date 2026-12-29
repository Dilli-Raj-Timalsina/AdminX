import { type IEntity, searchesOf } from "adminxjs/entities";
import { Check, ChevronDown } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getAllEntities, getEntity } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { type Row, defaultSort, describeRow, idOf, includeOf, labelOf, withArticle } from "@/lib/records";
import { cn } from "@/lib/utils";

/** How many records load at a time. */
const PAGE_SIZE = 20;
/** How long typing must pause before the search runs. */
const SEARCH_DELAY_MS = 300;

/** The records found so far, the search that found them, and how many there are in all. */
type Found = { search: string; rows: Row[]; pages: number; total: number };

type RecordSelectProps = Omit<ComponentPropsWithoutRef<"button">, "value" | "onChange"> & {
  /** The entity whose records can be chosen. */
  target: IEntity;
  /** The id of the chosen record as text, or "" for none. */
  value: string;
  onChange: (id: string) => void;
  /** The chosen record, if it's known already. Otherwise it's read from the API, to show its name. */
  record?: Row | null;
  /** Offers "None", for a field that can be empty. */
  optional?: boolean;
  placeholder?: string;
};

const scrollTo = (option: HTMLElement | null) => option?.scrollIntoView({ block: "nearest" });

/** The record with this id: the one given, or else read from the API. Undefined until it's there. */
const useRecord = (entity: IEntity, id: string, given: Row | null | undefined) => {
  const [record, setRecord] = useState(given ?? undefined);
  const current = record && idOf(entity, record) === id ? record : undefined;
  const isMissing = id !== "" && current === undefined;
  useEffect(() => {
    if (!isMissing) return;
    let ignore = false;
    getEntity(id, entity.dbConfig.tableName).then(({ data }) => {
      if (!ignore && data?.responseObject) setRecord(data.responseObject);
    });
    return () => {
      ignore = true;
    };
  }, [entity, id, isMissing]);
  return [current, setRecord] as const;
};

/**
 * Chooses a record of an entity by its name: a button that opens a list, with a search box when there's something to
 * search in. The list comes from the API a page at a time, so it doesn't matter how many records there are.
 */
export const RecordSelect = forwardRef<HTMLButtonElement, RecordSelectProps>(
  ({ target, value, onChange, record: given, optional = false, placeholder, className, ...trigger }, ref) => {
    const { entities } = useConfig();
    const [record, setRecord] = useRecord(target, value, given);
    const [isOpen, setIsOpen] = useState(false);
    const [searchText, setSearchText] = useState("");
    const [found, setFound] = useState<Found | null>(null);
    const [error, setError] = useState<string>();
    // The option that the arrow keys are on, by its place in the list. None at -1.
    const [active, setActive] = useState(-1);
    const listId = useId();
    const optionId = (index: number) => `${listId}-${index}`;
    const list = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);
    // Only the last request counts: typing went on after the others, or the list was closed.
    const lastRequest = useRef<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);

    const plural = target.display.pluralName.toLowerCase();
    const singular = target.display.singularName.toLowerCase();
    const searches = searchesOf(target, entities);
    const rows = found?.rows ?? [];
    const hasMore = found !== null && rows.length < found.total;
    const choices: Array<Row | null> = [...(optional && found && !found.search ? [null] : []), ...rows];

    const load = async (text: string, page: number) => {
      const request = `${page}: ${text}`;
      if (lastRequest.current === request) return; // It's on its way, as when an arrow key is held at the end.
      lastRequest.current = request;
      const params = { page, pageSize: PAGE_SIZE, sort: defaultSort(target), include: includeOf(target, entities) };
      const result = await getAllEntities(target.dbConfig.tableName, { ...params, search: text });
      if (lastRequest.current !== request) return;
      lastRequest.current = null;
      setError(result.error);
      if (result.error) return;
      const { rows: read = [], total = 0 } = result.data?.responseObject ?? {};
      setFound({ search: text, rows: page > 1 ? [...rows, ...read] : read, pages: page, total });
      if (page > 1) return;
      // A search is most likely for its first result. Without one, start at the record that's chosen.
      const chosen = read.findIndex((row: Row) => idOf(target, row) === value);
      setActive(text ? 0 : chosen < 0 ? -1 : chosen + (optional ? 1 : 0));
    };
    const loadMore = () => {
      if (found && hasMore) void load(found.search, found.pages + 1);
    };

    const handleOpenChange = (open: boolean) => {
      setIsOpen(open);
      clearTimeout(timer.current);
      lastRequest.current = null;
      if (!open) return; // What's in it stays while it fades out.
      setSearchText("");
      setFound(null);
      setError(undefined);
      setActive(-1);
      void load("", 1);
    };
    const handleSearch = (text: string) => {
      setSearchText(text);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(text.trim(), 1), SEARCH_DELAY_MS);
    };
    const choose = (row: Row | null) => {
      setRecord(row ?? undefined);
      onChange(row ? idOf(target, row) : "");
      handleOpenChange(false);
    };

    const moveTo = (index: number) => {
      setActive(index);
      scrollTo(document.getElementById(optionId(index)));
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const last = choices.length - 1;
      if (event.key === "ArrowDown") {
        if (active < last) moveTo(active + 1);
        else loadMore();
      } else if (event.key === "ArrowUp") {
        if (active > 0) moveTo(active - 1);
      } else if (event.key === "Enter") {
        // While a search is still to run, the options are those of the one before.
        const isCurrent = found?.search === searchText.trim();
        if (isCurrent && active in choices) choose(choices[active]);
      } else return;
      event.preventDefault();
    };

    // The keyboard stays in the search box, or in the list when there is none, and this says where it is in the list.
    const listKeys = {
      onKeyDown: handleKeyDown,
      "aria-activedescendant": active in choices ? optionId(active) : undefined,
    };

    const status = () => {
      if (error) return `The ${plural} couldn't be loaded: ${error}`;
      if (!found) return `Loading ${plural}…`;
      if (!found.total) return found.search ? `No ${plural} match “${found.search}”` : `No ${plural} yet`;
      const names = found.total === 1 ? singular : plural;
      return hasMore ? `${rows.length} of ${found.total} ${names}` : `${found.total} ${names}`;
    };
    // With every record in view, only a screen reader needs to be told how many there are.
    const isStatusShown = Boolean(error) || !found || !found.total || hasMore;

    return (
      // Modal, so that it can be scrolled in a dialog, which stops the rest of the page from scrolling.
      <Popover open={isOpen} onOpenChange={handleOpenChange} modal>
        <PopoverTrigger asChild>
          <button
            type="button"
            ref={ref}
            // biome-ignore lint/a11y/useSemanticElements: a <select> can't search, or load its options in pages.
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listId : undefined}
            className={cn(
              "flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-left text-sm ring-offset-background focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
              className,
            )}
            {...trigger}
          >
            <span className="truncate">
              {value === ""
                ? (placeholder ?? `Choose ${withArticle(singular)}`)
                : record
                  ? labelOf(target, record, entities)
                  : value}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={`Choose ${withArticle(singular)}`}
          className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[max(var(--radix-popover-trigger-width),16rem)] flex-col"
        >
          {searches.length > 0 && (
            <Input
              ref={search}
              type="search"
              role="combobox"
              aria-label={`Search ${plural}`}
              aria-autocomplete="list"
              aria-expanded
              aria-controls={listId}
              placeholder={`Search ${plural}…`}
              title={`Finds text in ${searches.map(({ field }) => field.inputOptions.label).join(", ")}`}
              autoComplete="off"
              value={searchText}
              onChange={(event) => handleSearch(event.target.value)}
              className="shrink-0 rounded-b-none border-0 border-b"
              {...listKeys}
            />
          )}
          <div
            ref={list}
            id={listId}
            // biome-ignore lint/a11y/useSemanticElements: the same.
            role="listbox"
            aria-label={target.display.pluralName}
            tabIndex={searches.length ? -1 : 0}
            // Keeps the keyboard in the search box while the mouse is used.
            onMouseDown={(event) => event.preventDefault()}
            className={cn("min-h-0 overflow-y-auto outline-none", choices.length > 0 && "p-1")}
            {...(!searches.length && listKeys)}
          >
            {choices.map((row, index) => {
              const id = row ? idOf(target, row) : "";
              const details = row && describeRow(target, row, entities);
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: keys go to the search box, or to the list without one.
                <div
                  key={id}
                  ref={id === value ? scrollTo : undefined}
                  id={optionId(index)}
                  // biome-ignore lint/a11y/useSemanticElements: the same.
                  role="option"
                  aria-selected={id === value}
                  tabIndex={-1}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(row)}
                  className={cn(
                    "relative cursor-default select-none rounded-sm py-1.5 pl-8 pr-2 text-sm",
                    index === active && "bg-accent text-accent-foreground",
                  )}
                >
                  {id === value && <Check className="absolute left-2 top-2 h-4 w-4" aria-hidden />}
                  <div className="truncate">{row ? labelOf(target, row, entities) : "None"}</div>
                  {details && <div className="truncate text-xs text-muted-foreground">{details}</div>}
                </div>
              );
            })}
          </div>
          <div
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground",
              choices.length > 0 && "border-t",
              !isStatusShown && "sr-only",
            )}
          >
            <output className={error && "text-destructive dark:text-red-400"}>{status()}</output>
            {hasMore && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => {
                  loadMore();
                  (search.current ?? list.current)?.focus(); // The button goes away with the last page.
                }}
              >
                Show more
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    );
  },
);
RecordSelect.displayName = "RecordSelect";
