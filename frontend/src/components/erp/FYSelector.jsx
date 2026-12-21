import React from "react";
import { CalendarRange, Lock } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useFY } from "@/lib/fy";
import { cn } from "@/lib/utils";

export function FYSelector({ className }) {
  const { fy, years, setFy, selected, defaultCode } = useFY();
  if (!fy || !years.length) return null;
  return (
    <div className={cn("flex items-center", className)} title="Reporting year for dashboards and reports. Switching never changes any saved transaction.">
      <Select value={fy} onValueChange={setFy}>
        <SelectTrigger data-testid="header-fy-selector" aria-label="Reporting financial year"
          className={cn("h-9 w-auto min-w-[124px] sm:w-[150px] gap-1.5 text-xs font-semibold whitespace-nowrap",
            selected?.status === "CLOSED" ? "border-slate-300 bg-slate-100 text-slate-700" : "border-[hsl(188_60%_80%)] bg-[hsl(188_70%_97%)] text-[hsl(188_78%_24%)]")}>
          {selected?.status === "CLOSED" ? <Lock className="h-3.5 w-3.5 shrink-0" /> : <CalendarRange className="h-3.5 w-3.5 shrink-0" />}
          <SelectValue>{selected?.label || fy}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end" position="popper" sideOffset={6} data-testid="header-fy-options">
          <div className="px-2 py-1.5 text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">Reporting financial year</div>
          {years.map((y) => (
            <SelectItem key={y.code} value={y.code} data-testid={`header-fy-option-${y.code}`}>
              <span className="flex items-center gap-2">
                {y.label}
                {y.code === defaultCode && <span className="text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 px-1">Current</span>}
                {y.status === "CLOSED" && <span className="text-[10px] rounded bg-slate-100 text-slate-600 border px-1">Closed</span>}
                {y.status === "DRAFT" && <span className="text-[10px] rounded bg-amber-50 text-amber-700 border border-amber-200 px-1">Future</span>}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
