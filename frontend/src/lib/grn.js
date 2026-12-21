import { api } from "@/lib/api";
import { toast } from "sonner";

/**
 * Open a Goods Receipt Note slip PDF in a new tab.
 *
 * The PDF endpoint requires an Authorization header, so we fetch the bytes
 * via the authenticated axios client, build a blob URL and open it. The URL
 * is revoked a minute later so Chrome has time to render the tab.
 */
export async function openGrnPdf(grnId) {
  try {
    const r = await api.get(`/purchase-orders/grns/${grnId}/pdf`, { responseType: "blob" });
    const blob = new Blob([r.data], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast.error("Could not open the GRN slip");
  }
}
