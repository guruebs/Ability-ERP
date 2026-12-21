import { useAuth } from "@/lib/auth";
import { useCanDelete } from "@/lib/canDelete";

/**
 * Who may reverse a Goods Receipt Note. Mirrors the backend rule in
 * ``_can_reverse_grn``: Admin / Management OR a user holding the
 * ``Purchase Head`` role.
 */
export function useCanReverseGrn() {
  const { user } = useAuth();
  const canDelete = useCanDelete();
  if (canDelete) return true;
  const roleName = user?.role?.name || "";
  return roleName === "Purchase Head";
}
