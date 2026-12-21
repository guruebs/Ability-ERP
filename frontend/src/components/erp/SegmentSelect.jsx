import React, { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

export const FALLBACK_SEGMENT_CATEGORIES = [
  "Energy, Power and Renewable",
  "Industrial and Manufacturing",
  "Water and Environmental",
  "Automation and Digital Solutions",
  "Electrical and Engineering",
  "Products and Services",
];

let cachedSegments = null;
let inflightSegments = null;

export function invalidateSegmentCatalogCache() {
  cachedSegments = null;
}

export function useSegmentCatalog() {
  const [data, setData] = useState(cachedSegments);
  useEffect(() => {
    if (cachedSegments) {
      setData(cachedSegments);
      return;
    }
    inflightSegments =
      inflightSegments ||
      api
        .get("/segments")
        .then((r) => {
          cachedSegments = r.data;
          return r.data;
        })
        .catch(() => null)
        .finally(() => {
          inflightSegments = null;
        });
    inflightSegments.then((res) => {
      if (res) setData(res);
    });
  }, []);
  const refresh = async () => {
    invalidateSegmentCatalogCache();
    const r = await api.get("/segments");
    cachedSegments = r.data;
    setData(r.data);
    return r.data;
  };
  return { data, refresh };
}

/**
 * Searchable Business Segment selector grouped by category.
 * Uses the centralized DB-persistent `/api/segments` catalog.
 */
export function SegmentSelect({
  value = "",
  onValueChange,
  onSelectSegment,
  valueType = "name", // "name" | "id"
  activeOnly = true,
  allowInactive = false,
  includeAll = false,
  allValue = "all",
  allLabel = "All business segments",
  placeholder = "Select business segment…",
  searchPlaceholder = "Search business segment or category…",
  disabled = false,
  className,
  testId,
}) {
  const [open, setOpen] = useState(false);
  const { data } = useSegmentCatalog();
  const rawItems = useMemo(() => data?.items || [], [data?.items]);
  const categories = useMemo(
    () => (data?.categories?.length ? data.categories : FALLBACK_SEGMENT_CATEGORIES),
    [data?.categories]
  );

  const visibleItems = useMemo(() => {
    const valStr = String(value || "");
    return rawItems.filter((s) => {
      if (!activeOnly || allowInactive) return true;
      if (s.is_active !== false) return true;
      // Always keep currently selected historical inactive segment visible
      if (valStr && (String(s.name) === valStr || String(s.id) === valStr)) return true;
      return false;
    });
  }, [rawItems, activeOnly, allowInactive, value]);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const c of categories) map.set(c, []);
    for (const s of visibleItems) {
      const cat = s.category || "Other";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(s);
    }
    return Array.from(map.entries()).filter(([, list]) => list.length > 0);
  }, [categories, visibleItems]);

  const selected = useMemo(() => {
    const v = String(value || "");
    if (!v || (includeAll && v === allValue)) return null;
    return visibleItems.find((s) =>
      valueType === "id" ? String(s.id) === v : String(s.name).toLowerCase() === v.toLowerCase()
    );
  }, [visibleItems, value, valueType, includeAll, allValue]);

  const displayLabel = useMemo(() => {
    const v = String(value || "");
    if (includeAll && (!v || v === allValue)) return allLabel;
    if (selected) return selected.is_active === false ? `${selected.name} (Inactive)` : selected.name;
    if (v && v !== allValue) return v;
    return null;
  }, [value, includeAll, allValue, allLabel, selected]);

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          data-testid={testId}
          className={cn(
            "w-full justify-between font-normal h-9 px-3 text-sm",
            !displayLabel && "text-muted-foreground",
            className
          )}
        >
          <span className="truncate">{displayLabel || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[300px] p-0" align="start">
        <Command>
          <CommandInput placeholder={searchPlaceholder} className="h-9" />
          <CommandList className="max-h-72">
            <CommandEmpty>No matching business segment.</CommandEmpty>
            {includeAll && (
              <CommandGroup>
                <CommandItem
                  key={allValue}
                  value={`${allLabel} all`}
                  onSelect={() => {
                    onValueChange?.(allValue);
                    onSelectSegment?.(null);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4 shrink-0", String(value || allValue) === allValue ? "opacity-100" : "opacity-0")} />
                  <span>{allLabel}</span>
                </CommandItem>
              </CommandGroup>
            )}
            {grouped.map(([cat, list]) => (
              <CommandGroup key={cat} heading={cat}>
                {list.map((seg) => {
                  const optVal = valueType === "id" ? String(seg.id) : seg.name;
                  const isSel = valueType === "id"
                    ? String(value) === String(seg.id)
                    : String(value || "").toLowerCase() === seg.name.toLowerCase();
                  return (
                    <CommandItem
                      key={seg.id}
                      value={`${seg.name} ${seg.category} ${seg.code || ""}`}
                      onSelect={() => {
                        onValueChange?.(optVal);
                        onSelectSegment?.(seg);
                        setOpen(false);
                      }}
                    >
                      <Check className={cn("mr-2 h-4 w-4 shrink-0", isSel ? "opacity-100" : "opacity-0")} />
                      <span className="truncate flex-1">{seg.name}</span>
                      {seg.is_active === false && (
                        <span className="ml-2 text-[10px] uppercase tracking-wide text-amber-700 border border-amber-300 bg-amber-50 rounded px-1">
                          Inactive
                        </span>
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
