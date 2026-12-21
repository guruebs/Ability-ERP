import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard, ShieldOff as ShieldOffIcon, Users, ClipboardList, FolderOpen, ShieldCheck, LogIn, UserCog, Settings, HardDrive, ChevronsLeft,
  ChevronsRight, Search, LogOut, KeyRound, Menu, FileSpreadsheet, Calculator, PencilRuler, ShoppingCart, Boxes, Factory,
  BadgeCheck, Truck, FileOutput, HardHat, MessagesSquare, Timer, Wrench, ShieldPlus, Landmark, QrCode, DatabaseBackup, Building2, Clock,
  Laptop, Receipt, Wallet, Target, CalendarRange, BarChart3, Trash2, Hash, PackageOpen, UserCheck, Sun, Moon, Link2, FileCheck2, Layers, Rocket, BookOpen,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { api, lastApiAt, APP_VERSION, APP_BUILD_DATE } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/erp/common";
import ChangePasswordDialog from "@/components/erp/ChangePasswordDialog";
import TwoStepDialog from "@/components/erp/TwoStepDialog";
import { NotificationBell } from "@/components/erp/NotificationBell";
import { FYSelector } from "@/components/erp/FYSelector";
import { FYProvider } from "@/lib/fy";

const NAV = [
  { group: "Overview", items: [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard.view", id: "dashboard" },
    { to: "/tasks", label: "Task Manager", icon: ClipboardList, perm: "tasks.view", id: "tasks" },
    { to: "/mis", label: "Management MIS Dashboard", icon: BarChart3, perm: "mis.view", id: "mis-top", orProductionDashboard: true },
    { to: "/purchase/dashboard", label: "Purchase Dashboard", icon: BarChart3, perm: "purchase_orders.view", id: "purchase-dashboard" },
    { to: "/purchase/vendor-dashboard", label: "Vendor & Invoice KPI", icon: BarChart3, perm: "vendor_onboarding.view", id: "vendor-dashboard" },
  ] },
  { group: "CRM & Pre-sales", items: [
    { to: "/crm", label: "CRM Pipeline", icon: MessagesSquare, perm: "crm.view", id: "crm" },
    { to: "/crm/leads", label: "Leads", icon: Users, perm: "crm.view", id: "leads" },
    { to: "/crm/enquiries", label: "Enquiries", icon: ClipboardList, perm: "crm.view", id: "enquiries" },
    { to: "/quotations", label: "Quotations", icon: FileSpreadsheet, perm: "quotations.view", id: "quotations" },
    { to: "/sales-targets", label: "Sales Targets", icon: Target, perm: "crm.view", id: "sales-targets" },
    { to: "/boq", label: "Bill of Quantities", icon: Calculator, perm: "boq.view", id: "boq" },
  ] },
  { group: "Engineering", items: [
    { to: "/engineering/drawings", label: "Engineering & Drawings", icon: PencilRuler, perm: "drawings.view", id: "drawings" },
    { to: "/engineering/drawings?tab=work-orders", label: "Work Order Release", icon: Rocket, perm: ["drawings.view", "orders.view"], id: "work-order-release" },
    { to: "/boq", label: "Bill of Quantities (BOQ)", icon: Calculator, perm: "boq.view", id: "eng-boq" },
    { to: "/approvals/work-orders", label: "Work Order Approvals", icon: ShieldCheck, perm: ["drawings.view", "orders.view"], id: "work-order-approvals", engineeringOrManagement: true },
  ] },
  { group: "Purchase", items: [
    { to: "/purchase/vendors", label: "Vendors", icon: Factory, perm: "vendors.view", id: "vendors" },
    { to: "/purchase/vendor-onboarding", label: "Vendor Onboarding", icon: UserCheck, perm: "vendor_onboarding.view", id: "vendor-onboarding" },
    { to: "/purchase/rfqs", label: "RFQs & Quotes", icon: ShoppingCart, perm: "rfqs.view", id: "rfqs" },
    { to: "/purchase/boms", label: "Bill of Materials", icon: Boxes, perm: "boms.view", id: "boms" },
    { to: "/purchase/orders", label: "Purchase Orders", icon: ClipboardList, perm: "purchase_orders.view", id: "purchase-orders" },
    { to: "/purchase/requisitions", label: "Purchase Requisitions", icon: ClipboardList, perm: "purchase_orders.view", id: "purchase-requisitions" },
    { to: "/po-tracking", label: "PO-SO Linkage Report", icon: Link2, perm: "purchase_orders.view", id: "po-tracking" },
  ] },
  { group: "Sales & Orders", items: [
    { to: "/customers", label: "Customers", icon: Building2, perm: "customers.view", id: "customers" },
    { to: "/orders", label: "Orders", icon: ClipboardList, perm: "orders.view", id: "orders" },
    { to: "/proforma", label: "Proforma Invoices", icon: Receipt, perm: "proforma.view", id: "proforma" },
  ] },
  { group: "Inventory & Production", items: [
    { to: "/inventory", label: "Inventory & Stores", icon: Boxes, perm: "inventory.view", id: "inventory" },
    { to: "/stores/work-orders", label: "Released Work Orders", icon: PackageOpen, perm: "inventory.view", id: "released-work-orders" },
    { to: "/stores/reservations", label: "Project Reservations", icon: Boxes, perm: "inventory.view", id: "reservations" },
    { to: "/production", label: "Production Jobs", icon: Factory, perm: "production.view", id: "production" },
    { to: "/manufacturing", label: "Manufacturing Work Orders", icon: Factory, perm: "production.view", id: "manufacturing-work-orders" },
    { to: "/production/readiness", label: "Production Readiness", icon: Factory, perm: "production.view", id: "production-readiness" },
    { to: "/qa", label: "QA / FAT", icon: BadgeCheck, perm: "qa_fat.view", id: "qa" },
    { to: "/trace", label: "Serial Trace", icon: Hash, perm: "inventory.view", id: "trace" },
  ] },
  { group: "Execution", items: [
    { to: "/dispatch", label: "Dispatch", icon: Truck, perm: "dispatch.view", id: "dispatch" },
    { to: "/challans", label: "Delivery Challans", icon: FileOutput, perm: "challans.view", id: "challans" },
    { to: "/projects", label: "Projects & Site", icon: HardHat, perm: "projects.view", id: "projects" },
    { to: "/mom", label: "Minutes of Meeting", icon: MessagesSquare, perm: "mom.view", id: "mom" },
    { to: "/timesheets", label: "Timesheets", icon: Timer, perm: "timesheets.view", id: "timesheets" },
  ] },
  { group: "Service & AMC", items: [
    { to: "/service", label: "Service Desk & Orders", icon: Wrench, perm: "service.view", id: "service" },
    { to: "/service-engineer", label: "Engineer Portal", icon: HardHat, perm: "service.view", id: "service-engineer" },
    { to: "/amc", label: "AMC & Equipment", icon: ShieldPlus, perm: "amc.view", id: "amc" },
    { to: "/warranty-certificates", label: "Warranty Certificates", icon: FileCheck2, perm: "warranty.view", id: "warranty-certificates" },
  ] },
  { group: "Accounts & MIS", items: [
    { to: "/accounts", label: "Accounts (AR/AP)", icon: Landmark, perm: "accounts.view", id: "accounts" },
    { to: "/accounts/vendor-invoices", label: "Vendor Invoices", icon: FileSpreadsheet, perm: "vendor_invoices.view", id: "vendor-invoices" },
    { to: "/accounts/vendor-payments", label: "Vendor Payments", icon: Wallet, perm: "vendor_payments.view", id: "vendor-payments" },
    { to: "/expenses", label: "Expense Claims", icon: Receipt, perm: "expenses.view", id: "expenses" },
    { to: "/finance/reports", label: "Financial Reports", icon: BarChart3, perm: ["accounts.view", "mis.view", "finance_admin.view"], id: "finance-reports" },
    { to: "/reports/project", label: "Project Material Report", icon: BarChart3, perm: "inventory.view", id: "project-material-report" },
  ] },
  { group: "Human Resources", items: [
    { to: "/hr/employees", label: "Employees", icon: Users, perm: "hr.view", id: "hr-employees" },
    { to: "/hr/leaves", label: "Leave", icon: ClipboardList, perm: "hr.view", id: "hr-leaves" },
    { to: "/hr/attendance", label: "Attendance", icon: ShieldCheck, perm: "hr.view", id: "hr-attendance" },
    { to: "/hr/payroll", label: "Payroll", icon: Landmark, perm: "hr.view", id: "hr-payroll" },
    { to: "/assets", label: "Assets", icon: Laptop, perm: "assets.view", id: "assets" },
    { to: "/appraisals", label: "Appraisals", icon: Target, perm: "appraisals.view", id: "appraisals" },
  ] },
  { group: "My HR", items: [
    { to: "/hr/my-leave", label: "My Leave", icon: ClipboardList, id: "hr-my-leave" },
    { to: "/hr/my-attendance", label: "My Attendance", icon: ShieldCheck, id: "hr-my-attendance" },
    { to: "/hr/my-payslips", label: "My Payslips", icon: Landmark, id: "hr-my-payslips" },
    { to: "/assets/mine", label: "My Assets", icon: Laptop, id: "my-assets" },
    { to: "/expenses/mine", label: "My Expenses", icon: Wallet, id: "my-expenses" },
    { to: "/appraisals/mine", label: "My Appraisal", icon: Target, id: "my-appraisal" },
  ] },
  { group: "Documents", items: [{ to: "/documents", label: "Document Repository", icon: FolderOpen, perm: "documents.view", id: "documents" }] },
  { group: "Governance", items: [
    { to: "/audit", label: "Audit History", icon: ShieldCheck, perm: "audit.view", id: "audit" },
    { to: "/audit?tab=logins", label: "Login History", icon: LogIn, perm: "audit.view", id: "login-history" },
  ] },
  { group: "Administration", items: [
    { to: "/admin/users", label: "Users & Permissions", icon: UserCog, perm: "users.view", id: "users" },
    { to: "/admin/portal-users", label: "Customer Portal Users", icon: Users, perm: "portal_admin.view", id: "portal-users" },
    { to: "/admin/qr", label: "QR Code Tokens", icon: QrCode, perm: "qr.view", id: "qr" },
    { to: "/admin/backup", label: "Backup", icon: DatabaseBackup, perm: "backup.view", id: "backup" },
    { to: "/admin/financial-settings", label: "Financial Settings", icon: CalendarRange, perm: "finance_admin.view", id: "financial-settings" },
    { to: "/admin/settings", label: "System Configuration", icon: Settings, perm: "settings.view", id: "settings" },
    { to: "/admin/settings?tab=segments", label: "Business Segments", icon: Layers, perm: "settings.view", id: "business-segments" },
    { to: "/admin/storage", label: "Storage Management", icon: HardDrive, perm: "settings.view", id: "storage" },
    { to: "/admin/recycle-bin", label: "Recycle Bin", icon: Trash2, adminOnly: true, id: "recycle-bin" },
    { to: "/ai", label: "ABILITY AI", icon: Sparkles, aiAdminOnly: true, id: "ability-ai" },
  ] },
];

const ROADMAP = [];

function SidebarBody({ collapsed, onNavigate }) {
  const { can, user } = useAuth();
  const dept = (user?.department?.code || "").toUpperCase();
  const roleName = user?.role?.name || "";
  const roleLevel = user?.role?.level || "";
  const isAdminOrMgmt = dept === "ITA" || dept === "MGT" || roleName === "System Administrator" || roleName === "Managing Director" || roleLevel === "ADMIN";
  const canProdDash = dept === "PRD" || isAdminOrMgmt; // mirrors lib/canProductionDashboard
  const loc = useLocation();
  const isActive = (to) => {
    const [path, qs] = to.split("?");
    if (path === "/") return loc.pathname === "/";
    if (qs) return loc.pathname === path && loc.search.includes(qs);
    return (
      loc.pathname.startsWith(path) &&
      !(path === "/audit" && loc.search.includes("tab=logins")) &&
      !(path === "/engineering/drawings" && loc.search.includes("tab=work-orders"))
    );
  };
  return (
    <TooltipProvider delayDuration={100}>
      <nav className="flex-1 overflow-y-auto sidebar-scroll px-3 py-4 space-y-5">
        {NAV.map((g) => {
          const items = g.items.filter((i) => {
          if (i.aiAdminOnly) return String(user?.username || "").toLowerCase() === "admin";
            if (i.adminOnly) return isAdminOrMgmt;
            if (i.managementOnly) return isAdminOrMgmt;
            if (i.engineeringOrManagement) return dept === "ENG" || isAdminOrMgmt;
            if (i.orProductionDashboard && canProdDash) return true;
            return !i.perm || (Array.isArray(i.perm) ? i.perm.some((p) => can(p)) : can(i.perm));
          });
          if (!items.length) return null;
          return (
            <div key={g.group}>
              {!collapsed && <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">{g.group}</div>}
              <div className="space-y-0.5">
                {items.map((i) => {
                  const active = isActive(i.to);
                  const link = (
                    <NavLink key={i.to} to={i.to} onClick={onNavigate} data-testid={`sidebar-nav-${i.id}-link`}
                      className={cn("flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
                        active ? "bg-[hsl(188_78%_28%)] text-white font-medium" : "text-slate-300 hover:text-white hover:bg-white/5",
                        collapsed && "justify-center px-0")}>
                      <i.icon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span className="truncate">{i.label}</span>}
                    </NavLink>
                  );
                  return collapsed ? (
                    <Tooltip key={i.to}><TooltipTrigger asChild>{link}</TooltipTrigger><TooltipContent side="right">{i.label}</TooltipContent></Tooltip>
                  ) : link;
                })}
              </div>
            </div>
          );
        })}
        <div>
          {!collapsed && <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Upcoming phases</div>}
          <div className="space-y-0.5" data-testid="sidebar-roadmap">
            {ROADMAP.map(([label, Icon, ph]) => (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <div aria-disabled className={cn("flex items-center gap-2.5 rounded-md px-3 py-1.5 text-[13px] text-slate-500 cursor-not-allowed select-none", collapsed && "justify-center px-0")}>
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <><span className="truncate flex-1">{label}</span><span className="text-[10px] font-semibold rounded bg-[hsl(var(--sidebar-muted))] border border-[hsl(var(--sidebar-border))] px-1.5 py-0.5 text-slate-400">P{ph}</span></>}
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right">{label} â€” scheduled for Phase {ph}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      </nav>
    </TooltipProvider>
  );
}

function Brand({ collapsed }) {
  return (
    <div className={cn("h-16 flex items-center border-b border-[hsl(var(--sidebar-border))] bg-white", collapsed ? "justify-center px-1" : "px-3")} data-testid="brand-block">
      <img
        src="/ability-logo.png"
        alt="Ability Automation Solutions Pvt. Ltd."
        className={cn("object-contain", collapsed ? "h-8 w-10" : "h-10 w-full max-w-[200px]")}
        data-testid="brand-logo"
      />
    </div>
  );
}

function SessionPill() {
  const { user } = useAuth();
  const [left, setLeft] = useState(null);
  useEffect(() => {
    const t = setInterval(() => {
      const ms = user.session_timeout_minutes * 60000 - (Date.now() - lastApiAt);
      setLeft(Math.max(0, Math.ceil(ms / 60000)));
    }, 5000);
    return () => clearInterval(t);
  }, [user]);
  if (left === null) return null;
  return (
    <div data-testid="session-timeout-indicator" title="Idle session timeout"
      className={cn("hidden sm:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs tabular", left <= 5 ? "border-amber-300 bg-amber-50 text-amber-800" : "bg-white text-slate-600")}>
      <Clock className="h-3.5 w-3.5" />{left} min
    </div>
  );
}

function GlobalSearch({ open, setOpen }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [res, setRes] = useState({ orders: [], docs: [] });
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      if (q.trim().length < 2) { setRes({ orders: [], docs: [] }); return; }
      const [o, d] = await Promise.all([
        can("orders.view") ? api.get("/orders", { params: { q, page_size: 6 } }).then((r) => r.data.items).catch(() => []) : [],
        can("documents.view") ? api.get("/documents", { params: { q, page_size: 6 } }).then((r) => r.data.items).catch(() => []) : [],
      ]);
      setRes({ orders: o, docs: d });
    }, 250);
    return () => clearTimeout(t);
  }, [q, open, can]);
  const go = (path) => { setOpen(false); setQ(""); nav(path); };
  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput data-testid="global-search-input" placeholder="Search orders, POs, customers, documentsâ€¦" value={q} onValueChange={setQ} />
      <CommandList data-testid="global-search-results">
        <CommandEmpty>{q.trim().length < 2 ? "Type at least 2 characters" : "No matches found"}</CommandEmpty>
        {res.orders.length > 0 && (
          <CommandGroup heading="Orders">
            {res.orders.map((o) => (
              <CommandItem key={`o${o.id}`} value={`o-${o.order_no}-${o.project_name}-${o.customer_name}`} onSelect={() => go(`/orders/${o.id}`)} data-testid={`global-search-order-${o.id}`}>
                <ClipboardList className="h-4 w-4 mr-2 text-primary" />
                <div className="min-w-0 flex-1"><div className="font-mono text-xs">{o.order_no}</div><div className="text-xs text-muted-foreground truncate">{o.customer_name} Â· {o.project_name}</div></div>
                <StatusBadge status={o.status} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {res.docs.length > 0 && (
          <CommandGroup heading="Documents">
            {res.docs.map((d) => (
              <CommandItem key={`d${d.id}`} value={`d-${d.doc_no}-${d.title}`} onSelect={() => go(`/documents?doc=${d.id}`)} data-testid={`global-search-doc-${d.id}`}>
                <FolderOpen className="h-4 w-4 mr-2 text-slate-500" />
                <div className="min-w-0 flex-1"><div className="text-sm truncate">{d.title} <span className="text-xs text-muted-foreground">{d.revision_label}</span></div><div className="text-xs text-muted-foreground font-mono">{d.doc_no} Â· {d.order_no}</div></div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

export default function AppShell() {
  const { user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("aas_sidebar") === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [twoStepOpen, setTwoStepOpen] = useState(false);
  const [downloadingManual, setDownloadingManual] = useState(false);
  useEffect(() => { localStorage.setItem("aas_sidebar", collapsed ? "1" : "0"); }, [collapsed]);
  useEffect(() => {
    const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearchOpen(true); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const initials = user.full_name.split(" ").map((x) => x[0]).slice(0, 2).join("");

  const downloadUserManual = async () => {
    if (downloadingManual) return;
    setDownloadingManual(true);
    try {
      const resp = await api.get("/user-manual.pdf", { responseType: "blob" });
      const blob = new Blob([resp.data], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "ABILITY_ERP_Employee_User_Manual.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast.success("ABILITY ERP Employee User Manual PDF downloaded");
    } catch {
      toast.error("Could not download User Manual PDF");
    } finally {
      setDownloadingManual(false);
    }
  };

  return (
    <FYProvider>
    <div className="min-h-screen flex bg-background">
      <aside data-testid="app-shell-sidebar" className={cn("hidden lg:flex flex-col sticky top-0 h-screen bg-[hsl(var(--sidebar))] border-r border-[hsl(var(--sidebar-border))] transition-[width] duration-200", collapsed ? "w-[72px]" : "w-[264px]")}>
        <Brand collapsed={collapsed} />
        <SidebarBody collapsed={collapsed} />
        <button data-testid="sidebar-collapse-button" onClick={() => setCollapsed(!collapsed)}
          className="h-11 border-t border-[hsl(var(--sidebar-border))] text-slate-400 hover:text-white flex items-center justify-center gap-2 text-xs">
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
      </aside>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="p-0 w-[280px] bg-[hsl(var(--sidebar))] border-[hsl(var(--sidebar-border))] flex flex-col">
          <Brand collapsed={false} />
          <SidebarBody collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 sticky top-0 z-30 bg-card border-b flex items-center gap-3 px-3 md:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} data-testid="mobile-menu-button"><Menu className="h-5 w-5" /></Button>
          <button data-testid="global-search-trigger" onClick={() => setSearchOpen(true)}
            className="flex-1 min-w-0 md:flex-none md:w-[460px] h-9 rounded-md border bg-slate-50 hover:bg-white px-3 flex items-center gap-2 text-sm text-muted-foreground transition-colors">
            <Search className="h-4 w-4" /><span className="truncate">Search orders, POs, documentsâ€¦</span>
            <kbd className="ml-auto hidden md:inline text-[10px] border rounded px-1.5 py-0.5 bg-white">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-2 sm:gap-3 shrink-0">
            <FYSelector />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs hidden sm:inline-flex"
              disabled={downloadingManual}
              onClick={downloadUserManual}
              title="Download Complete Employee User Manual (PDF)"
              data-testid="download-user-manual-button"
            >
              <BookOpen className="h-3.5 w-3.5 text-primary" />
              <span className="hidden xl:inline">{downloadingManual ? "Generatingâ€¦" : "User Manual"}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              data-testid="theme-toggle-button"
            >
              {theme === "dark" ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-600" />}
            </Button>
            <SessionPill />
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button data-testid="user-menu-trigger" className="flex items-center gap-2.5 rounded-md hover:bg-slate-50 px-1.5 py-1">
                  <div className="h-8 w-8 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center">{initials}</div>
                  <div className="hidden md:block text-left leading-tight">
                    <div className="text-sm font-medium text-slate-900">{user.full_name}</div>
                    <div className="text-[11px] text-muted-foreground">{user.department.name} Â· {user.role.name}</div>
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>
                  <div className="text-sm">{user.full_name}</div>
                  <div className="text-xs font-normal text-muted-foreground">{user.employee_code} Â· @{user.username}</div>
                  <div className="text-xs font-normal text-muted-foreground">{user.designation}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={downloadUserManual} data-testid="user-menu-download-manual">
                  <BookOpen className="h-4 w-4 mr-2 text-primary" />Employee User Manual (PDF)
                </DropdownMenuItem>
                {user.can_change_password !== false && <DropdownMenuItem onClick={() => setPwOpen(true)} data-testid="user-menu-change-password"><KeyRound className="h-4 w-4 mr-2" />Change password</DropdownMenuItem>}
                <DropdownMenuItem onClick={() => setTwoStepOpen(true)} data-testid="user-menu-two-step">
                  {user.mfa_enabled ? <ShieldCheckIcon className="h-4 w-4 mr-2 text-emerald-600" /> : <ShieldOffIcon className="h-4 w-4 mr-2 text-slate-400" />}
                  Two-step login
                  <span className={cn("ml-auto text-[10px] rounded px-1.5 py-0.5 border", user.mfa_enabled ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200")}>
                    {user.mfa_enabled ? "On" : "Off"}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => signOut()} data-testid="user-menu-logout" className="text-red-700"><LogOut className="h-4 w-4 mr-2" />Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6 min-w-0"><Outlet /></main>
        <footer className="px-6 py-3 text-[11px] text-muted-foreground border-t bg-card flex flex-wrap gap-x-4 justify-between">
          <span>Ability Automation Solutions Pvt. Ltd. Â· <span data-testid="app-version">Ability ERP v{APP_VERSION} ({fmtDate(APP_BUILD_DATE)})</span></span>
          <span>All times in IST Â· Activity is audited</span>
        </footer>
      </div>
      <GlobalSearch open={searchOpen} setOpen={setSearchOpen} />
      <ChangePasswordDialog open={pwOpen || !!user.must_change_password} forced={!!user.must_change_password} onOpenChange={setPwOpen} />
      <TwoStepDialog open={twoStepOpen} onOpenChange={setTwoStepOpen} />
    </div>
    </FYProvider>
  );
}

