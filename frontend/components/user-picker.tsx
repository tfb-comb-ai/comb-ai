"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDown, Loader2, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UserRefCard } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { filterPeople, highlight, secondaryLine, type PickerPerson } from "@/lib/person-match";
import { cn } from "@/lib/utils";

export type { PickerPerson } from "@/lib/person-match";

type Common = {
  id?: string;

  people?: PickerPerson[];

  search?: (q: string, signal?: AbortSignal) => Promise<PickerPerson[]>;

  searchKey?: readonly unknown[];

  known?: PickerPerson[];
  exclude?: readonly string[];




  directory?: {
    search: (q: string, signal?: AbortSignal) => Promise<PickerPerson[]>;
    searchKey: readonly unknown[];
  };

  optionTag?: (id: string) => React.ReactNode;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
};

type Single = Common & {
  multiple?: false;

  trigger?: React.ReactElement;
  value: string;
  onChange: (id: string, person?: PickerPerson) => void;
};
type Multiple = Common & {
  multiple: true;
  value: readonly string[];
  onChange: (ids: string[]) => void;
};

const initial = (p: PickerPerson) => (p.display_name || p.code || "?").trim().slice(0, 1);

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((part, i) =>
        part.hit ? (
          <mark key={i} className="text-foreground rounded-sm bg-amber-200/70 dark:bg-amber-500/40">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}






export function PersonLabel({
  person,
  query = "",
  compact = false,
  card,
}: {
  person: PickerPerson;
  query?: string;
  compact?: boolean;
  card?: { space?: string; spacePerms?: readonly string[] };
}) {
  useLocale();
  const second = secondaryLine(person);
  const sources = person.sources ?? [];
  const label = (
    <span className="flex min-w-0 items-center gap-2" title={person.user_id}>
      <span
        aria-hidden
        className={cn(
          "bg-muted text-muted-foreground inline-flex shrink-0 items-center justify-center rounded-full font-medium",
          compact ? "size-5 text-[10px]" : "size-7 text-xs",
        )}
      >
        {initial(person)}
      </span>
      <span className="flex min-w-0 flex-col text-left">
        <span className="truncate text-sm">
          <Marked text={person.display_name || person.user_id} query={query} />
          {person.enabled === false && (
            <span className="text-muted-foreground ml-1 text-xs">
              {translate("host:m_a8c3698b5b8c")}
            </span>
          )}
        </span>
        {!compact && (second || person.sources) && (
          <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
            {second && (
              <span className="truncate" data-person-secondary>
                <Marked text={second} query={query} />
              </span>
            )}
            {person.sources && (
              <span className="shrink-0 rounded border px-1 text-[10px] leading-4">
                {sources.length ? sources.join(" · ") : translate("host:m_1ceaefc63b48")}
              </span>
            )}
          </span>
        )}
      </span>
    </span>
  );
  return card ? (
    <UserRefCard
      id={person.user_id}
      name={person.display_name}
      space={card.space}
      spacePerms={card.spacePerms}
      triggerClassName="block max-w-full min-w-0 text-left hover:opacity-80"
    >
      {label}
    </UserRefCard>
  ) : (
    label
  );
}

export function useDebounced(value: string, ms: number) {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setCurrent(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return current;
}





export function UserPicker(props: Single | Multiple) {
  useLocale();
  const { people, search, searchKey, known, exclude, optionTag, disabled, className, directory } =
    props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 200);

  const [picked, setPicked] = useState<Record<string, PickerPerson>>({});
  const remote = useQuery({
    queryKey: [...(searchKey ?? ["user-picker"]), "search", debounced.trim()],
    queryFn: ({ signal }) => search!(debounced.trim(), signal),
    enabled: open && !!search,
    staleTime: 30_000,
  });
  const fromDirectory = useQuery({
    queryKey: [...(directory?.searchKey ?? ["user-picker-directory"]), debounced.trim()],
    queryFn: ({ signal }) => directory!.search(debounced.trim(), signal),
    enabled: open && !!directory && debounced.trim().length >= 2,
    staleTime: 30_000,
  });
  const directoryOptions = useMemo(() => {
    const skip = new Set(exclude ?? []);
    return (fromDirectory.data ?? []).filter((p) => !skip.has(p.user_id));
  }, [fromDirectory.data, exclude]);
  const options = useMemo(() => {
    const list = search ? (remote.data ?? []) : filterPeople(people ?? [], query);
    const skip = new Set(exclude ?? []);
    return list.filter((p) => !skip.has(p.user_id));
  }, [search, remote.data, people, query, exclude]);
  const byId = useMemo(() => {
    const map = new Map<string, PickerPerson>();
    for (const p of [...(known ?? []), ...(people ?? []), ...Object.values(picked)])
      map.set(p.user_id, p);
    return map;
  }, [known, people, picked]);
  const lookup = (id: string): PickerPerson => byId.get(id) ?? { user_id: id, display_name: id };
  const selected = props.multiple ? props.value : props.value ? [props.value] : [];
  const shownQuery = search ? debounced : query;

  const pick = (person: PickerPerson) => {
    setPicked((prev) => ({ ...prev, [person.user_id]: person }));
    if (props.multiple) {
      const has = props.value.includes(person.user_id);
      props.onChange(
        has ? props.value.filter((id) => id !== person.user_id) : [...props.value, person.user_id],
      );
    } else {
      props.onChange(person.user_id, person);
      setOpen(false);
    }
  };

  const item = (person: PickerPerson, tag?: React.ReactNode) => (
    <CommandItem
      key={person.user_id}
      value={person.user_id}
      data-user-option={person.user_id}
      data-checked={selected.includes(person.user_id) ? "true" : undefined}
      onSelect={() => pick(person)}
    >
      <PersonLabel person={person} query={shownQuery} />
      {tag ?? optionTag?.(person.user_id)}
    </CommandItem>
  );

  const list = (
    <Command shouldFilter={false} loop>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={translate("host:m_ce2b1e11ef08")}
        data-user-picker-input
      />
      <CommandList>
        {search && remote.isFetching && !remote.data ? (
          <div role="status" className="text-muted-foreground flex justify-center py-4">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : null}
        {remote.error ? (
          <p role="alert" className="text-destructive px-3 py-2 text-xs">
            {translate("host:m_3cd108537118", {
              v0: remote.error instanceof Error ? remote.error.message : String(remote.error),
            })}
          </p>
        ) : null}
        {!(search && !remote.data) && !directoryOptions.length && (
          <CommandEmpty>{translate("host:m_cac311ffdad3")}</CommandEmpty>
        )}
        {directory ? (
          <>
            {options.length > 0 && (
              <CommandGroup heading={translate("host:m_be9ce3527c47")}>
                {options.map(item)}
              </CommandGroup>
            )}
            {fromDirectory.error ? (
              <p role="alert" className="text-destructive px-3 py-2 text-xs">
                {translate("host:m_3cd108537118", {
                  v0:
                    fromDirectory.error instanceof Error
                      ? fromDirectory.error.message
                      : String(fromDirectory.error),
                })}
              </p>
            ) : null}
            {directoryOptions.length > 0 && (
              <CommandGroup heading={translate("host:m_14f186b2245c")} data-directory-group>
                {directoryOptions.map((person) =>
                  item(
                    person,
                    <Badge variant="outline" className="ml-auto shrink-0 text-[10px]">
                      {translate("host:m_4510234739ac")}
                    </Badge>,
                  ),
                )}
              </CommandGroup>
            )}
          </>
        ) : (
          options.map((person) => item(person))
        )}
      </CommandList>
    </Command>
  );

  const popover = (trigger: React.ReactNode) => (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn("w-(--radix-popover-trigger-width) min-w-72 p-0", directory && "min-w-96")}
      >
        {list}
      </PopoverContent>
    </Popover>
  );

  if (props.multiple) {
    return (
      <div className={cn("flex min-w-0 flex-col gap-2", className)} data-user-picker="multiple">
        {selected.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((id) => {
              const person = lookup(id);
              return (
                <Badge
                  key={id}
                  variant="secondary"
                  data-user-chip={id}
                  className="max-w-full gap-1 py-0.5 pr-0.5"
                >
                  <PersonLabel person={person} compact />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-5"
                    disabled={disabled}
                    aria-label={translate("host:m_98c6bb316e68", {
                      v0: person.display_name || id,
                    })}
                    onClick={() => props.onChange(props.value.filter((x) => x !== id))}
                  >
                    <X className="size-3" />
                  </Button>
                </Badge>
              );
            })}
          </div>
        )}
        {popover(
          <Button
            id={props.id}
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={disabled}
            aria-label={props["aria-label"]}
          >
            <Plus />
            {props.placeholder ?? translate("host:m_a9fd84c36ccd")}
          </Button>,
        )}
      </div>
    );
  }

  const current = props.value ? lookup(props.value) : null;
  if (props.trigger) return popover(props.trigger);
  return popover(
    <Button
      id={props.id}
      type="button"
      variant="outline"
      role="combobox"
      aria-expanded={open}
      aria-label={props["aria-label"]}
      disabled={disabled}
      data-user-picker="single"
      className={cn("h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal", className)}
    >
      {current ? (
        <PersonLabel person={current} />
      ) : (
        <span className="text-muted-foreground">
          {props.placeholder ?? translate("host:m_a9fd84c36ccd")}
        </span>
      )}
      <ChevronsUpDown className="text-muted-foreground ml-2 size-4 shrink-0" />
    </Button>,
  );
}
