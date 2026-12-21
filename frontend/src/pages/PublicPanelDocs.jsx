import React, { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import axios from "axios";
import {
  Download,
  FileArchive,
  FileText,
  FolderOpen,
  Search,
  AlertCircle,
  CheckCircle2,
  Layers,
  MapPin,
  Building2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { API } from "@/lib/api";

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateShort(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function PublicPanelDocs() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const [query, setQuery] = useState("");
  const [zipBusy, setZipBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, data: null, error: "" });
    axios
      .get(`${API}/public/panel-docs/${encodeURIComponent(token)}`)
      .then((res) => {
        if (!cancelled) setState({ loading: false, data: res.data, error: "" });
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err?.response?.data?.detail || "This panel QR link is invalid or has been revoked.";
          setState({ loading: false, data: null, error: msg });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const allFiles = useMemo(() => {
    if (!state.data) return [];
    const docs = state.data.documents || [];
    const dwgs = state.data.drawings || [];
    return [...docs, ...dwgs];
  }, [state.data]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allFiles;
    return allFiles.filter((f) =>
      [f.doc_no, f.title, f.filename, f.category_name, f.category_code]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }, [allFiles, query]);

  const triggerDownloadAll = async () => {
    if (!state.data || state.data.downloadable_files === 0) return;
    setZipBusy(true);
    try {
      const res = await axios.get(
        `${API}/public/panel-docs/${encodeURIComponent(token)}/download-all.zip`,
        { responseType: "blob" }
      );
      const cd = res.headers["content-disposition"] || "";
      const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
      const fname = match ? decodeURIComponent(match[1]) : `${state.data.order.order_no || "Panel"}_Documents.zip`;
      const href = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = href;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 2500);
    } finally {
      setZipBusy(false);
    }
  };

  if (state.loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" data-testid="panel-docs-loading">
        <div className="text-center space-y-3">
          <div className="h-9 w-9 rounded-full border-2 border-[hsl(188_78%_28%)] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-600 font-medium">Loading panel documentation…</p>
        </div>
      </div>
    );
  }

  if (state.error || !state.data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-5" data-testid="panel-docs-error">
        <div className="max-w-md w-full bg-white border rounded-xl shadow-sm p-7 text-center">
          <AlertCircle className="h-11 w-11 text-red-600 mx-auto" />
          <h1 className="text-lg font-semibold text-slate-900 mt-3">Panel QR Unavailable</h1>
          <p className="text-sm text-slate-600 mt-1.5">{state.error}</p>
        </div>
      </div>
    );
  }

  const { company, order, downloadable_files } = state.data;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col" data-testid="public-panel-docs-page">
      {/* Top Company Header */}
      <header className="bg-[hsl(215_32%_14%)] text-white border-b border-slate-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-white rounded-md p-1.5 shrink-0 shadow-sm">
              <img src="/ability-logo.png" alt={company.name} className="h-8 w-auto object-contain" />
            </div>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-semibold truncate">{company.name}</div>
              <div className="text-[11px] text-teal-300 uppercase tracking-wider font-medium">
                Panel Documentation Portal
              </div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-emerald-300 font-medium shrink-0">
            <CheckCircle2 className="h-4 w-4" />
            Verified Sales Order QR
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* Order Identity Card */}
        <section className="bg-white border rounded-xl shadow-sm p-5" data-testid="panel-docs-order-card">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-[hsl(188_78%_28%)] text-white font-mono text-xs sm:text-sm font-semibold px-2.5 py-1" data-testid="panel-docs-order-no">
                  SO: {order.order_no}
                </span>
                {order.project_code && (
                  <span className="inline-flex items-center rounded-md bg-slate-100 text-slate-700 font-mono text-xs px-2 py-1">
                    {order.project_code}
                  </span>
                )}
              </div>
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight" data-testid="panel-docs-project-name">
                {order.project_name}
              </h1>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs sm:text-sm text-slate-600 pt-0.5">
                {order.customer_name && (
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-slate-400" />
                    {order.customer_name}
                  </span>
                )}
                {order.project_location && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    {order.project_location}
                  </span>
                )}
                {order.customer_po_no && (
                  <span className="font-mono text-xs text-slate-500">
                    PO: {order.customer_po_no}
                  </span>
                )}
              </div>
            </div>

            {downloadable_files > 0 && (
              <Button
                onClick={triggerDownloadAll}
                disabled={zipBusy}
                className="bg-[hsl(188_78%_28%)] hover:bg-[hsl(188_78%_23%)] text-white shrink-0 h-10 px-4"
                data-testid="panel-docs-download-all-btn"
              >
                <FileArchive className="h-4 w-4 mr-2" />
                {zipBusy ? "Preparing ZIP…" : `Download All (.ZIP)`}
              </Button>
            )}
          </div>

          {(order.panel_items || []).length > 0 && (
            <div className="mt-4 pt-3.5 border-t">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" />
                Panels &amp; Scope ({order.panel_items.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {order.panel_items.map((it) => (
                  <div key={it.line_no} className="text-xs bg-slate-50 border rounded-md px-2.5 py-1 text-slate-700">
                    <span className="font-medium">{it.description}</span>
                    <span className="text-slate-500 ml-1.5 tabular">× {it.quantity} {it.unit}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Uploaded Documents Section */}
        <section className="bg-white border rounded-xl shadow-sm overflow-hidden" data-testid="panel-docs-files-section">
          <div className="px-5 py-3.5 border-b bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Uploaded Documents &amp; Drawings
              </h2>
              <p className="text-xs text-slate-500">
                {allFiles.length} document{allFiles.length === 1 ? "" : "s"} linked to Sales Order {order.order_no}
              </p>
            </div>
            {allFiles.length > 0 && (
              <div className="relative w-full sm:w-64">
                <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-slate-400" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter documents…"
                  className="pl-8 h-9 bg-white text-sm"
                  data-testid="panel-docs-search-input"
                />
              </div>
            )}
          </div>

          {allFiles.length === 0 ? (
            <div className="p-10 text-center" data-testid="panel-docs-empty">
              <FolderOpen className="h-10 w-10 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700 mt-3">No documents uploaded yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Documents uploaded to Sales Order {order.order_no} (GA drawings, wiring diagrams, BOM, FAT reports, and O&amp;M manuals) will appear here automatically.
              </p>
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No uploaded documents match “{query}”.
            </div>
          ) : (
            <div className="divide-y" data-testid="panel-docs-list">
              {filteredFiles.map((file) => (
                <div
                  key={`${file.kind}-${file.id}`}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  data-testid={`panel-doc-item-${file.id}`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-lg bg-[hsl(188_90%_95%)] text-[hsl(188_78%_28%)] flex items-center justify-center shrink-0 mt-0.5">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm text-slate-900 truncate">
                          {file.title}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide rounded bg-slate-100 text-slate-700 px-1.5 py-0.5">
                          {file.category_name}
                        </span>
                        <span className="text-[10px] font-mono rounded bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5">
                          {file.revision_label}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-mono text-[11px]">{file.doc_no}</span>
                        <span>·</span>
                        <span className="truncate max-w-[240px]">{file.filename}</span>
                        <span>·</span>
                        <span className="tabular">{formatBytes(file.file_size)}</span>
                        <span>·</span>
                        <span>{formatDateShort(file.updated_at)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 sm:ml-4">
                    {file.has_file ? (
                      <a
                        href={`${API.replace(/\/api$/, "")}${file.download_url}`}
                        download={file.filename}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[hsl(188_78%_28%)] text-[hsl(188_78%_28%)] hover:bg-[hsl(188_78%_28%)] hover:text-white px-3 py-1.5 text-xs font-medium transition-colors w-full sm:w-auto"
                        data-testid={`panel-doc-download-${file.id}`}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400 italic">File unavailable</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t bg-white py-3.5 px-4 text-center text-xs text-slate-500">
        {company.name} {company.city ? `· ${company.city}` : ""} {company.phone ? `· ${company.phone}` : ""}
      </footer>
    </div>
  );
}
