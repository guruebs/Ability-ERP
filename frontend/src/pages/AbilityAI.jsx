import React, { useState } from "react";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Sparkles, Send, Loader2, Bot, User } from "lucide-react";

export default function AbilityAI() {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  if (String(user?.username || "").toLowerCase() !== "admin") {
    return <div className="p-8 text-center">Access restricted. Administrator only.</div>;
  }

  async function sendMessage(e) {
    e.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    setMessages(old => [...old, { role: "user", text: message }]);
    setInput("");
    setBusy(true);
    try {
      const response = await api.post("/ai/chat", { message });
      setMessages(old => [...old, { role: "ai", text: response.data.reply }]);
    } catch (error) {
      setMessages(old => [...old, { role: "ai", text: errMsg(error, "AI service unavailable.") }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-8 space-y-6">
      <div className="flex items-center gap-4">
        <div className="rounded-2xl bg-primary/10 p-3"><Sparkles className="w-8 h-8 text-primary" /></div>
        <div><h1 className="text-2xl font-bold">ABILITY AI Command Centre</h1><p className="text-sm text-muted-foreground">Your ERP AI assistant · Administrator access</p></div>
      </div>
      <div className="rounded-xl border bg-card min-h-[420px] flex flex-col">
        <div className="flex-1 p-5 space-y-4 overflow-y-auto">
          {messages.length === 0 && <div className="text-center py-20 text-muted-foreground"><Bot className="w-12 h-12 mx-auto mb-3" /><p className="font-medium">Welcome to ABILITY AI</p><p className="text-sm mt-2">Ask your business or ERP-related questions.</p></div>}
          {messages.map((m, i) => <div key={i} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}><div className="max-w-[85%] rounded-xl border p-4 whitespace-pre-wrap text-sm">{m.text}</div></div>)}
          {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> ABILITY AI is thinking...</div>}
        </div>
        <form onSubmit={sendMessage} className="border-t p-4 flex gap-2">
          <input value={input} onChange={e => setInput(e.target.value)} maxLength={4000} placeholder="Ask ABILITY AI..." className="flex-1 min-w-0 rounded-lg border bg-background px-4 py-3 text-sm" disabled={busy} />
          <button type="submit" disabled={busy || !input.trim()} className="rounded-lg bg-primary text-primary-foreground px-5 disabled:opacity-50"><Send className="w-5 h-5" /></button>
        </form>
      </div>
    </div>
  );
}
