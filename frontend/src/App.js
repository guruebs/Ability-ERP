import React from "react";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider, useAuth } from "@/lib/auth";
import { ThemeProvider } from "@/lib/theme";
import AppShell from "@/components/erp/AppShell";
import { Loading } from "@/components/erp/common";
import Login from "@/pages/Login";
import ForcePasswordChange from "@/pages/ForcePasswordChange";
import { Employees as HREmployees } from "@/pages/HR/Employees";
import { Leaves as HRLeaves } from "@/pages/HR/Leaves";
import { Attendance as HRAttendance } from "@/pages/HR/Attendance";
import { Payroll as HRPayroll } from "@/pages/HR/Payroll";
import { MyPayslips as HRMyPayslips } from "@/pages/HR/MyPayslips";
import { MyLeave as HRMyLeave } from "@/pages/HR/MyLeave";
import { MyAttendance as HRMyAttendance } from "@/pages/HR/MyAttendance";
import Assets from "@/pages/Assets";
import { MyAssets } from "@/pages/MyAssets";
import Expenses from "@/pages/Expenses";
import { MyExpenses } from "@/pages/MyExpenses";
import Appraisals from "@/pages/Appraisals";
import { MyAppraisal } from "@/pages/MyAppraisal";
import Dashboard from "@/pages/Dashboard";
import Customers from "@/pages/Customers";
import Orders from "@/pages/Orders";
import OrderForm from "@/pages/OrderForm";
import OrderControlCentre from "@/pages/OrderControlCentre";
import Documents from "@/pages/Documents";
import AuditHistory from "@/pages/AuditHistory";
import UsersPermissions from "@/pages/UsersPermissions";
import SystemConfig from "@/pages/SystemConfig";
import Challans from "@/pages/Challans";
import Proforma from "@/pages/Proforma";
import Storage from "@/pages/Storage";
import CRMDashboard from "@/pages/CRMDashboard";
import Leads from "@/pages/Leads";
import Enquiries from "@/pages/Enquiries";
import Quotations from "@/pages/Quotations";
import SalesTargets from "@/pages/SalesTargets";
import BOQ from "@/pages/BOQ";
import Drawings from "@/pages/Drawings";
import Vendors from "@/pages/Vendors";
import RFQs from "@/pages/RFQs";
import PurchaseOrders from "@/pages/PurchaseOrders";
import PurchaseRequisitions from "@/pages/PurchaseRequisitions";
import PurchaseDashboard from "@/pages/PurchaseDashboard";
import ProjectReservations from "@/pages/ProjectReservations";
import ProductionReadiness from "@/pages/ProductionReadiness";
import ProjectMaterialReport from "@/pages/ProjectMaterialReport";
import BOMs from "@/pages/BOMs";
import Inventory from "@/pages/Inventory";
import Trace from "@/pages/Trace";
import Production from "@/pages/Production";
import QAFat from "@/pages/QAFat";
import Dispatch from "@/pages/Dispatch";
import Projects from "@/pages/Projects";
import MOM from "@/pages/MOM";
import Timesheets from "@/pages/Timesheets";
import Service from "@/pages/Service";
import ServiceEngineerPortal from "@/pages/ServiceEngineerPortal";
import AMC from "@/pages/AMC";
import Accounts from "@/pages/Accounts";
import MIS from "@/pages/MIS";
import PortalAdmin from "@/pages/PortalAdmin";
import QRAdmin from "@/pages/QRAdmin";
import Backup from "@/pages/Backup";
import Notifications from "@/pages/Notifications";
import QRPrintSheet from "@/pages/QRPrintSheet";
import QRLanding from "@/pages/QRLanding";
import PublicPanelDocs from "@/pages/PublicPanelDocs";
import PortalApp from "@/pages/Portal";
import FinancialSettings from "@/pages/FinancialSettings";
import FinancialReports from "@/pages/FinancialReports";
import RecycleBin from "@/pages/RecycleBin";
import WorkOrderApprovals from "@/pages/WorkOrderApprovals";
import MaterialIssue from "@/pages/MaterialIssue";
import ReleasedWorkOrders from "@/pages/ReleasedWorkOrders";
import IssueSlipPrint from "@/pages/IssueSlipPrint";
import ReturnNotePrint from "@/pages/ReturnNotePrint";
import VendorRegistration from "@/pages/VendorRegistration";
import VendorPortal from "@/pages/VendorPortal";
import VendorOnboarding from "@/pages/VendorOnboarding";
import VendorInvoices from "@/pages/VendorInvoices";
import VendorPayments from "@/pages/VendorPayments";
import VendorDashboard from "@/pages/VendorDashboard";
import ManufacturingWorkOrders from "@/pages/ManufacturingWorkOrders";
import PoSoTracking from "@/pages/PoSoTracking";
import WarrantyCertificates from "@/pages/WarrantyCertificates";
import TaskManager from "@/pages/TaskManager";
import AbilityAI from "@/pages/AbilityAI";
import { ShieldAlert } from "lucide-react";
import { useCanProductionDashboard } from "@/lib/canProductionDashboard";

// MIS page: finance/sales KPIs need mis.view; the Production Dashboard section is
// also open to the Production department (see lib/canProductionDashboard).
function MisGuard({ children }) {
  const canProd = useCanProductionDashboard();
  return canProd ? children : <Guard perm="mis.view">{children}</Guard>;
}

function Guard({ perm, children }) {
  const { can } = useAuth();
  if (perm && !(Array.isArray(perm) ? perm.some((p) => can(p)) : can(perm))) {
    return (
      <div className="max-w-lg mx-auto mt-16 text-center" data-testid="access-denied">
        <ShieldAlert className="h-10 w-10 text-amber-600 mx-auto" />
        <h2 className="text-xl font-semibold mt-3">Access restricted</h2>
        <p className="text-sm text-muted-foreground mt-1">Your role does not include permission for this screen. Contact IT/Admin if you need access.</p>
      </div>
    );
  }
  return children;
}

function Home() {
  const { can } = useAuth();
  if (can("dashboard.view")) return <Dashboard />;
  if (can("orders.view")) return <Navigate to="/orders" replace />;
  if (can("documents.view")) return <Navigate to="/documents" replace />;
  return <Guard perm="dashboard.view" />;
}

function Root() {
  const { user, loading } = useAuth();
  if (loading) return <Loading text="Starting Ability Automation Solutionsâ€¦" />;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  if (user.must_change_password) {
    return <ForcePasswordChange />;
  }
  return (
    <Routes>
      <Route path="print/issue-slip/:id" element={<Guard perm="inventory.view"><IssueSlipPrint /></Guard>} />
      <Route path="print/return-note/:id" element={<Guard perm="inventory.view"><ReturnNotePrint /></Guard>} />
      <Route path="qr/print" element={<QRPrintSheet />} />
      <Route element={<AppShell />}>
        <Route index element={<Home />} />
        <Route path="ai" element={String(user?.username || "").toLowerCase() === "admin" ? <AbilityAI /> : <Navigate to="/" replace />} />
        <Route path="customers" element={<Guard perm="customers.view"><Customers /></Guard>} />
        <Route path="crm" element={<Guard perm="crm.view"><CRMDashboard /></Guard>} />
        <Route path="crm/leads" element={<Guard perm="crm.view"><Leads /></Guard>} />
        <Route path="crm/enquiries" element={<Guard perm="crm.view"><Enquiries /></Guard>} />
        <Route path="sales-targets" element={<Guard perm="crm.view"><SalesTargets /></Guard>} />
        <Route path="quotations" element={<Guard perm="quotations.view"><Quotations /></Guard>} />
        <Route path="boq" element={<Guard perm="boq.view"><BOQ /></Guard>} />
        <Route path="boq/:id" element={<Guard perm="boq.view"><BOQ /></Guard>} />
        <Route path="drawings" element={<Navigate to="/engineering/drawings" replace />} />
        <Route path="engineering/drawings" element={<Guard perm="drawings.view"><Drawings /></Guard>} />
        <Route path="purchase/vendors" element={<Guard perm="vendors.view"><Vendors /></Guard>} />
        <Route path="purchase/vendor-onboarding" element={<Guard perm="vendor_onboarding.view"><VendorOnboarding /></Guard>} />
        <Route path="purchase/vendor-dashboard" element={<Guard perm="vendor_onboarding.view"><VendorDashboard /></Guard>} />
        <Route path="purchase/rfqs" element={<Guard perm="rfqs.view"><RFQs /></Guard>} />
        <Route path="purchase/boms" element={<Guard perm="boms.view"><BOMs /></Guard>} />
        <Route path="purchase/orders" element={<Guard perm="purchase_orders.view"><PurchaseOrders /></Guard>} />
        <Route path="purchase/dashboard" element={<Guard perm="purchase_orders.view"><PurchaseDashboard /></Guard>} />
        <Route path="purchase/requisitions" element={<Guard perm="purchase_orders.view"><PurchaseRequisitions /></Guard>} />
        <Route path="stores/reservations" element={<Guard perm="inventory.view"><ProjectReservations /></Guard>} />
        <Route path="stores/work-orders" element={<Guard perm="inventory.view"><ReleasedWorkOrders /></Guard>} />
        <Route path="stores/issue/:orderId/:itemId" element={<Guard perm="inventory.view"><MaterialIssue /></Guard>} />
        <Route path="production/readiness" element={<Guard perm="production.view"><ProductionReadiness /></Guard>} />
        <Route path="reports/project/:boqId" element={<Guard perm="inventory.view"><ProjectMaterialReport /></Guard>} />
        <Route path="reports/project" element={<Guard perm="inventory.view"><ProjectMaterialReport /></Guard>} />
        <Route path="orders" element={<Guard perm="orders.view"><Orders /></Guard>} />
        <Route path="orders/new" element={<Guard perm="orders.create"><OrderForm /></Guard>} />
        <Route path="orders/:id/edit" element={<Guard perm="orders.edit"><OrderForm /></Guard>} />
        <Route path="orders/:id" element={<Guard perm="orders.view"><OrderControlCentre /></Guard>} />
        <Route path="approvals/work-orders" element={<Guard perm="orders.view"><WorkOrderApprovals /></Guard>} />
        <Route path="inventory" element={<Guard perm="inventory.view"><Inventory /></Guard>} />
        <Route path="trace" element={<Guard perm="inventory.view"><Trace /></Guard>} />
        <Route path="production" element={<Guard perm="production.view"><Production /></Guard>} />
        <Route path="qa" element={<Guard perm="qa_fat.view"><QAFat /></Guard>} />
        <Route path="dispatch" element={<Guard perm="dispatch.view"><Dispatch /></Guard>} />
        <Route path="challans" element={<Guard perm="challans.view"><Challans /></Guard>} />
        <Route path="proforma" element={<Guard perm="proforma.view"><Proforma /></Guard>} />
        <Route path="projects" element={<Guard perm="projects.view"><Projects /></Guard>} />
        <Route path="mom" element={<Guard perm="mom.view"><MOM /></Guard>} />
        <Route path="timesheets" element={<Guard perm="timesheets.view"><Timesheets /></Guard>} />
        <Route path="tasks" element={<Guard perm="tasks.view"><TaskManager /></Guard>} />
        <Route path="purchase/po-tracking" element={<Guard perm="purchase_orders.view"><PoSoTracking /></Guard>} />
        <Route path="po-tracking" element={<Guard perm="purchase_orders.view"><PoSoTracking /></Guard>} />
        <Route path="manufacturing" element={<Guard perm="production.view"><ManufacturingWorkOrders /></Guard>} />
        <Route path="warranty-certificates" element={<Guard perm="warranty.view"><WarrantyCertificates /></Guard>} />
        <Route path="service" element={<Guard perm="service.view"><Service /></Guard>} />
        <Route path="service-engineer" element={<Guard perm="service.view"><ServiceEngineerPortal /></Guard>} />
        <Route path="amc" element={<Guard perm="amc.view"><AMC /></Guard>} />
        <Route path="accounts" element={<Guard perm="accounts.view"><Accounts /></Guard>} />
        <Route path="accounts/vendor-invoices" element={<Guard perm="vendor_invoices.view"><VendorInvoices /></Guard>} />
        <Route path="accounts/vendor-payments" element={<Guard perm="vendor_payments.view"><VendorPayments /></Guard>} />
        <Route path="mis" element={<MisGuard><MIS /></MisGuard>} />
        <Route path="hr/employees" element={<Guard perm="hr.view"><HREmployees /></Guard>} />
        <Route path="hr/leaves" element={<Guard perm="hr.view"><HRLeaves /></Guard>} />
        <Route path="hr/attendance" element={<Guard perm="hr.view"><HRAttendance /></Guard>} />
        <Route path="hr/payroll" element={<Guard perm="hr.view"><HRPayroll /></Guard>} />
        <Route path="hr/my-payslips" element={<HRMyPayslips />} />
        <Route path="hr/my-leave" element={<HRMyLeave />} />
        <Route path="hr/my-attendance" element={<HRMyAttendance />} />
        <Route path="assets" element={<Guard perm="assets.view"><Assets /></Guard>} />
        <Route path="assets/mine" element={<MyAssets />} />
        <Route path="expenses" element={<Guard perm="expenses.view"><Expenses /></Guard>} />
        <Route path="expenses/mine" element={<MyExpenses />} />
        <Route path="appraisals" element={<Guard perm="appraisals.view"><Appraisals /></Guard>} />
        <Route path="appraisals/mine" element={<MyAppraisal />} />
        <Route path="admin/portal-users" element={<Guard perm="portal_admin.view"><PortalAdmin /></Guard>} />
        <Route path="admin/qr" element={<Guard perm="qr.view"><QRAdmin /></Guard>} />
        <Route path="admin/backup" element={<Guard perm="backup.view"><Backup /></Guard>} />
        <Route path="qr/:token" element={<QRLanding />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="documents" element={<Guard perm="documents.view"><Documents /></Guard>} />
        <Route path="audit" element={<Guard perm="audit.view"><AuditHistory /></Guard>} />
        <Route path="admin/users" element={<Guard perm="users.view"><UsersPermissions /></Guard>} />
        <Route path="admin/settings" element={<Guard perm="settings.view"><SystemConfig /></Guard>} />
        <Route path="admin/financial-settings" element={<Guard perm="finance_admin.view"><FinancialSettings /></Guard>} />
        <Route path="finance/reports" element={<Guard perm={["accounts.view", "mis.view", "finance_admin.view"]}><FinancialReports /></Guard>} />
        <Route path="admin/storage" element={<Guard perm="settings.view"><Storage /></Guard>} />
        <Route path="admin/recycle-bin" element={<RecycleBin />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/panel-docs/:token" element={<PublicPanelDocs />} />
            <Route path="/vendor-register" element={<VendorRegistration />} />
            <Route path="/vendor-register/status/:token" element={<VendorRegistration />} />
            <Route path="/vendor-portal/*" element={<VendorPortal />} />
            <Route path="/portal/*" element={<PortalApp />} />
            <Route path="*" element={<Root />} />
          </Routes>
          <Toaster richColors position="top-right" />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

