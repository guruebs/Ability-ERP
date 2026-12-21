import React, { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { ArrowRight, ExternalLink, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errText } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Loading } from "@/components/erp/common";

export default function QRLanding() {
  const { token } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    if (!user) {
      setState({ loading: false, data: null, error: "Please sign in to open this ERP QR link." });
      return;
    }
    api.get(`/qr/resolve/${token}`).then((r) => setState({ loading: false, data: r.data, error: null })).catch((e) => setState({ loading: false, data: null, error: errText(e) }));
  }, [token, user]);
  if (state.loading) return <Loading text="Resolving QR…" />;
  return (
    <div className="max-w-md mx-auto mt-16 text-center bg-card border rounded-lg p-8" data-testid="qr-landing">
      <Shield className="h-10 w-10 text-primary mx-auto mb-3" />
      <h1 className="text-xl font-semibold">QR Code</h1>
      {state.error && <p className="text-sm text-red-700 mt-2">{state.error}</p>}
      {state.data && (
        <>
          <p className="text-sm text-muted-foreground mt-2">{state.data.entity_type} · {state.data.label || `#${state.data.entity_id}`}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button onClick={() => nav(state.data.redirect_path)} data-testid="qr-open-btn">
              Open in ERP<ArrowRight className="h-4 w-4 ml-1.5" />
            </Button>
            {state.data.panel_docs_path && (
              <Button variant="outline" asChild data-testid="qr-open-panel-docs-btn">
                <Link to={state.data.panel_docs_path} target="_blank" rel="noreferrer">
                  Customer Docs<ExternalLink className="h-4 w-4 ml-1.5" />
                </Link>
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
