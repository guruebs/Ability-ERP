import { useAuth } from "@/lib/auth";

/**
 * Admin or Management privilege check. Mirrors backend
 * ``is_admin_or_management`` so the UI hides Delete buttons and Recycle Bin for
 * everyone else.
 */
export function useCanDelete() {
  const { user } = useAuth();
  if (!user) return false;
  const dept = (user.department?.code || "").toUpperCase();
  if (dept === "ITA" || dept === "MGT") return true;
  const roleName = user.role?.name || "";
  if (roleName === "System Administrator" || roleName === "Managing Director") return true;
  if ((user.role?.level || "") === "ADMIN") return true;
  return false;
}
