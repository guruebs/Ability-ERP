import { useAuth } from "@/lib/auth";
import { useCanDelete } from "@/lib/canDelete";

/**
 * Who may open the Production Dashboard section of the MIS page.
 * Mirrors backend ``routes/production_dashboard.can_view``: the Production
 * department, Management and IT/Admin. (``production.view`` alone is not used
 * because Sales, Engineering and QA also hold it.)
 */
export function useCanProductionDashboard() {
  const { user } = useAuth();
  const adminOrMgmt = useCanDelete();
  if (!user) return false;
  return (user.department?.code || "").toUpperCase() === "PRD" || adminOrMgmt;
}
