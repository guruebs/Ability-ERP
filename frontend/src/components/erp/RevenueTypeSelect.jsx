import React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const REVENUE_TYPES = [
  "Product Sale",
  "Project",
  "Engineering",
  "Installation",
  "Commissioning",
  "Service",
  "AMC",
  "Maintenance",
];

export function RevenueTypeSelect({
  value = "",
  onValueChange,
  includeAll = false,
  allValue = "all",
  allLabel = "All revenue types",
  placeholder = "Select revenue type",
  disabled = false,
  className,
  testId,
}) {
  const val = value || (includeAll ? allValue : undefined);
  return (
    <Select value={val} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger className={className} data-testid={testId}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {includeAll && <SelectItem value={allValue}>{allLabel}</SelectItem>}
        {REVENUE_TYPES.map((rt) => (
          <SelectItem key={rt} value={rt}>
            {rt}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
