import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Confirmation dialog with optional / required remarks. */
export function RemarksDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", requireRemarks, destructive, onConfirm, testId = "remarks-dialog", children }) {
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await onConfirm(remarks.trim()); setRemarks(""); onOpenChange(false); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent data-testid={testId} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700">Remarks{requireRemarks && <span className="text-red-600"> *</span>}</label>
          <Textarea data-testid={`${testId}-remarks-input`} value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3}
            placeholder={requireRemarks ? "Reason is required" : "Optional remarks"} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy} data-testid={`${testId}-cancel-button`}>Cancel</Button>
          <Button onClick={go} disabled={busy || (requireRemarks && !remarks.trim())} variant={destructive ? "destructive" : "default"}
            data-testid={`${testId}-confirm-button`}>{busy ? "Please wait…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
