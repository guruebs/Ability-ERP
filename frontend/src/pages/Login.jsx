import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck, KeyRound, Smartphone, Copy, ArrowLeft, Server, Lock, FileCheck2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { toast } from "sonner";
import { api, errText, APP_VERSION, APP_BUILD_DATE } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useAuth } from "@/lib/auth";

const PASSWORD_RULES = [
  { test: (p) => p.length >= 8, text: "At least 8 characters" },
  { test: (p) => /[A-Z]/.test(p) && /[a-z]/.test(p), text: "Upper & lower case letters" },
  { test: (p) => /\d/.test(p), text: "At least one digit" },
  { test: (p) => /[^A-Za-z0-9]/.test(p), text: "At least one special character" },
];

function Otp({ value, onChange, testId }) {
  return (
    <InputOTP maxLength={6} value={value} onChange={onChange} data-testid={testId} autoFocus>
      <InputOTPGroup>
        {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} className="h-12 w-11 text-lg" />)}
      </InputOTPGroup>
    </InputOTP>
  );
}

export default function Login() {
  const { signIn, expiredMsg, setExpiredMsg } = useAuth();
  const nav = useNavigate();
  const [step, setStep] = useState("creds");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [claimUser, setClaimUser] = useState("admin");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [mfaToken, setMfaToken] = useState("");
  const [name, setName] = useState("");
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let active = true;
    api.get("/auth/setup-status")
      .then((r) => {
        if (!active) return;
        if (r.data?.needs_admin_setup) {
          setClaimUser(r.data.username || "admin");
          setUsername(r.data.username || "admin");
          setStep("claim");
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const submitCreds = async (e) => {
    e.preventDefault();
    setErr(""); setBusy(true); setExpiredMsg(null);
    try {
      const r = await api.post("/auth/login", { username, password });
      // Password-only sign-in when two-step is not enabled for this user
      if (r.data.direct && r.data.token && r.data.user) {
        signIn(r.data.token, r.data.user);
        toast.success(`Welcome, ${r.data.full_name}`);
        nav("/");
        return;
      }
      setMfaToken(r.data.mfa_token); setName(r.data.full_name); setCode("");
      setStep("mfa");
    } catch (e2) { setErr(errText(e2, "Unable to sign in")); }
    setBusy(false);
  };

  const submitCode = async (e) => {
    e?.preventDefault();
    if (code.length !== 6) { setErr("Enter the 6-digit code from your authenticator app"); return; }
    setErr(""); setBusy(true);
    try {
      const r = await api.post("/auth/mfa/verify", { mfa_token: mfaToken, code });
      signIn(r.data.token, r.data.user);
      nav("/");
    } catch (e2) {
      setErr(errText(e2, "Verification failed"));
      setCode("");
      if ([401, 423].includes(e2?.response?.status) && /expired|locked/i.test(errText(e2))) setStep("creds");
    }
    setBusy(false);
  };

  const back = () => { setStep("creds"); setErr(""); setCode(""); setSetup(null); };

  const allRulesPass = PASSWORD_RULES.every((r) => r.test(newPassword));
  const claimMatches = newPassword.length > 0 && newPassword === confirmPassword;

  const submitClaim = async (e) => {
    e.preventDefault();
    if (!allRulesPass) { setErr("Password does not meet the password policy"); return; }
    if (!claimMatches) { setErr("New password and confirmation do not match"); return; }
    setErr(""); setBusy(true); setExpiredMsg(null);
    try {
      const r = await api.post("/auth/setup-admin-password", { new_password: newPassword });
      if (r.data.direct && r.data.token && r.data.user) {
        signIn(r.data.token, r.data.user);
        toast.success(`New password saved. Welcome, ${r.data.full_name}`);
        nav("/");
        return;
      }
      if (r.data.mfa_required) {
        setMfaToken(r.data.mfa_token); setName(r.data.full_name); setCode("");
        setStep("mfa");
      }
    } catch (e2) {
      setErr(errText(e2, "Unable to set admin password"));
    }
    setBusy(false);
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_1fr] bg-background">
      <section className="hidden lg:flex relative flex-col justify-between bg-[hsl(var(--sidebar))] text-white p-12 overflow-hidden">
        <div className="absolute inset-0 grid-lines opacity-40" aria-hidden />
        <div className="relative flex items-start">
          <div className="bg-white rounded-lg p-3 shadow-lg">
            <img src="/ability-logo.png" alt="Ability Automation Solutions Pvt. Ltd." className="h-14 w-auto object-contain" data-testid="login-brand-logo" />
          </div>
        </div>
        <div className="relative max-w-lg">
          <h1 className="font-heading text-4xl xl:text-5xl font-semibold leading-[1.1] tracking-tight">One record for every order — from enquiry to AMC.</h1>
          <p className="mt-5 text-slate-300 text-[15px] leading-relaxed">Panels, PLC/SCADA, RTU telemetry and turnkey projects managed in one controlled, audited workspace hosted on the company server.</p>
          <div className="mt-10 grid grid-cols-3 gap-4">
            {[[Server, "Runs on office LAN", "No cloud dependency"], [Lock, "Optional two-step", "Enable from your profile"], [FileCheck2, "Tamper-evident", "Append-only audit"]].map(([I, t, s]) => (
              <div key={t} className="rounded-lg border border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar-muted))] p-4">
                <I className="h-5 w-5 text-teal-300" />
                <div className="mt-3 text-sm font-medium">{t}</div>
                <div className="text-xs text-slate-400 mt-0.5">{s}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative text-xs text-slate-500">Noida, India · Authorised personnel only · All access is logged · <span data-testid="login-app-version">Ability ERP v{APP_VERSION} ({fmtDate(APP_BUILD_DATE)})</span></div>
      </section>

      <section className="login-wash flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-[420px]">
          <div className="lg:hidden flex items-center justify-center mb-8">
            <div className="bg-white rounded-lg p-2 shadow">
              <img src="/ability-logo.png" alt="Ability Automation Solutions Pvt. Ltd." className="h-10 w-auto object-contain" />
            </div>
          </div>
          <div className="bg-card border rounded-xl shadow-sm p-7" data-testid="login-card">
            {expiredMsg && step === "creds" && (
              <div className="mb-4 text-sm rounded-md border border-amber-200 bg-amber-50 text-amber-800 px-3 py-2" data-testid="session-expired-message">{expiredMsg}</div>
            )}
            {step === "claim" && (
              <form onSubmit={submitClaim} className="space-y-4" data-testid="admin-claim-form">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Set new admin password</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    Account lockout has been cleared for <span className="font-medium text-foreground">{claimUser}</span>. Choose a strong new password to sign in.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700" htmlFor="claim-u">Username</label>
                  <Input id="claim-u" value={claimUser} readOnly className="bg-muted/50" data-testid="claim-username-input" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700" htmlFor="claim-p1">New password</label>
                  <Input id="claim-p1" type="password" autoComplete="new-password" data-testid="claim-new-password-input" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required autoFocus />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700" htmlFor="claim-p2">Confirm new password</label>
                  <Input id="claim-p2" type="password" autoComplete="new-password" data-testid="claim-confirm-password-input" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
                </div>
                <ul className="text-xs space-y-1 bg-muted/40 border rounded-md p-3">
                  {PASSWORD_RULES.map((r, i) => {
                    const ok = r.test(newPassword);
                    return (
                      <li key={i} className={ok ? "text-emerald-700" : "text-muted-foreground"}>
                        <span className="inline-block w-4">{ok ? "\u2713" : "\u2022"}</span>{r.text}
                      </li>
                    );
                  })}
                  <li className={claimMatches ? "text-emerald-700" : "text-muted-foreground"}>
                    <span className="inline-block w-4">{claimMatches ? "\u2713" : "\u2022"}</span>Confirmation matches
                  </li>
                </ul>
                {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" data-testid="login-error">{err}</div>}
                <Button type="submit" className="w-full h-10" disabled={busy || !allRulesPass || !claimMatches} data-testid="claim-submit-button">
                  <KeyRound className="h-4 w-4 mr-2" />{busy ? "Saving…" : "Save password & sign in"}
                </Button>
                <div className="text-center">
                  <button type="button" onClick={back} className="text-xs text-muted-foreground hover:text-foreground">Back to standard sign-in</button>
                </div>
              </form>
            )}
            {step === "creds" && (
              <form onSubmit={submitCreds} className="space-y-4" data-testid="login-form">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
                  <p className="text-sm text-muted-foreground mt-1">Use your ERP username issued by IT/Admin.</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700" htmlFor="u">Username</label>
                  <Input id="u" autoComplete="username" data-testid="login-username-input" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus placeholder="Enter username" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700" htmlFor="p">Password</label>
                  <Input id="p" type="password" autoComplete="current-password" data-testid="login-password-input" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
                {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" data-testid="login-error">{err}</div>}
                <Button type="submit" className="w-full h-10" disabled={busy} data-testid="login-submit-button"><KeyRound className="h-4 w-4 mr-2" />{busy ? "Checking…" : "Continue"}</Button>
              </form>
            )}
            {step === "mfa" && (
              <form onSubmit={submitCode} className="space-y-5" data-testid="mfa-form">
                <button type="button" onClick={back} className="text-xs text-muted-foreground hover:text-slate-900 flex items-center gap-1" data-testid="mfa-back-button"><ArrowLeft className="h-3.5 w-3.5" />Back</button>
                <div>
                  <div className="h-10 w-10 rounded-full bg-accent flex items-center justify-center mb-3"><ShieldCheck className="h-5 w-5 text-primary" /></div>
                  <h2 className="text-xl font-semibold tracking-tight">Two-step verification</h2>
                  <p className="text-sm text-muted-foreground mt-1">Hi {name}, enter the 6-digit code shown in your authenticator app for <b>Ability Automation Solutions</b>.</p>
                </div>
                <Otp value={code} onChange={setCode} testId="mfa-otp-input" />
                {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" data-testid="login-error">{err}</div>}
                <Button type="submit" className="w-full h-10" disabled={busy || code.length !== 6} data-testid="mfa-verify-button">{busy ? "Verifying…" : "Verify & sign in"}</Button>
                <p className="text-[11px] text-muted-foreground">Lost your phone? Ask IT/Admin to reset your authenticator.</p>
              </form>
            )}
            {step === "setup" && setup && (
              <form onSubmit={submitCode} className="space-y-4" data-testid="mfa-setup-form">
                <button type="button" onClick={back} className="text-xs text-muted-foreground hover:text-slate-900 flex items-center gap-1"><ArrowLeft className="h-3.5 w-3.5" />Back</button>
                <div>
                  <div className="h-10 w-10 rounded-full bg-accent flex items-center justify-center mb-3"><Smartphone className="h-5 w-5 text-primary" /></div>
                  <h2 className="text-xl font-semibold tracking-tight">Set up your authenticator</h2>
                  <p className="text-sm text-muted-foreground mt-1">Two-step login is mandatory for every employee. Scan the code with Google or Microsoft Authenticator, then enter the 6-digit code.</p>
                </div>
                <div className="flex gap-4 items-center rounded-lg border bg-slate-50 p-3">
                  <img src={setup.qr_image} alt="Authenticator QR code" className="h-32 w-32 rounded bg-white border" data-testid="mfa-qr-image" />
                  <div className="min-w-0 text-xs space-y-1.5">
                    <div className="text-muted-foreground">Can't scan? Enter this key manually:</div>
                    <div className="font-mono text-[12px] break-all bg-white border rounded px-2 py-1" data-testid="mfa-manual-secret">{setup.secret}</div>
                    <button type="button" className="text-primary font-medium flex items-center gap-1" data-testid="mfa-copy-secret-button"
                      onClick={() => { navigator.clipboard?.writeText(setup.secret); toast.success("Key copied"); }}><Copy className="h-3 w-3" />Copy key</button>
                    <div className="text-muted-foreground">Account: {setup.username}</div>
                  </div>
                </div>
                <Otp value={code} onChange={setCode} testId="mfa-otp-input" />
                {err && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2" data-testid="login-error">{err}</div>}
                <Button type="submit" className="w-full h-10" disabled={busy || code.length !== 6} data-testid="mfa-enable-button">{busy ? "Verifying…" : "Activate & sign in"}</Button>
              </form>
            )}
          </div>
          <p className="text-center text-[11px] text-muted-foreground mt-6">Accounts lock after repeated failed attempts. Contact IT/Admin for access.</p>
          <p className="text-center text-[11px] text-muted-foreground mt-1.5 lg:hidden">Ability ERP v{APP_VERSION} ({fmtDate(APP_BUILD_DATE)})</p>
        </div>
      </section>
    </div>
  );
}
