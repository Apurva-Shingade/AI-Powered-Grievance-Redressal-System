"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Cpu, Database, FileSpreadsheet, Plus, RefreshCw, ShieldCheck, Webhook } from "lucide-react";

import api, { extractApiError } from "@/lib/api";
import { useAdminSession } from "@/lib/admin-auth";
import type { AuthorityNode } from "@/lib/grievance-store";

interface PolicyStatusResponse {
  policy_gate: { ready: boolean; version: string; checkpoint: string; error?: string | null };
  master_csv: { path: string; rows: number; threshold: number; ready: boolean; error?: string | null };
  case_memory: { ready: boolean; indexed_cases: number; error?: string | null };
  observability_enabled: boolean;
  dispatch_webhook_configured: boolean;
  webhook_outbox?: { pending: number; delivered: number; failed: number };
}

interface MasterRow {
  case_id: string;
  description: string;
  category: string;
  priority: string;
  tier: string;
  authority_id: string;
  region: string;
  resolution_note: string;
}

interface WebhookOutboxItem {
  id: number;
  idempotency_key: string;
  event_type: string;
  status: string;
  attempts: number;
  last_status_code?: number | null;
  last_error?: string | null;
  created_at: string;
  delivered_at?: string | null;
}

export default function PolicyReadinessPanel({ authorities }: { authorities: AuthorityNode[] }) {
  const session = useAdminSession();
  const sessionToken = session?.token;
  const isDistrict = session?.level === "DISTRICT";

  const [status, setStatus] = useState<PolicyStatusResponse | null>(null);
  const [rows, setRows] = useState<MasterRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookOutboxItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showAddRow, setShowAddRow] = useState(false);
  const [saving, setSaving] = useState(false);

  const [newRow, setNewRow] = useState({
    case_id: "",
    description: "",
    category: "Water Supply & Drainage",
    priority: "Medium" as "Critical" | "High" | "Medium" | "Low" | "None",
    tier: "TYPE_2_AUTOMATED" as "TYPE_1_SENSITIVE" | "TYPE_2_AUTOMATED" | "TYPE_3_INVALID",
    authority_id: "auth-water",
    region: "",
    resolution_note: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, truthRes, webhookRes] = await Promise.all([
        api.get<PolicyStatusResponse>("/policy/status"),
        api.get<{ rows: MasterRow[] }>("/policy/ground-truth"),
        api.get<WebhookOutboxItem[]>("/policy/webhooks", { params: { limit: 10 } }),
      ]);
      setStatus(statusRes.data);
      setRows(truthRes.data.rows || []);
      setWebhooks(webhookRes.data || []);
      setError("");
    } catch (cause) {
      setError(extractApiError(cause, "Could not load policy gate & integration readiness."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void load();
      }
    });
    return () => {
      active = false;
    };
  }, [load, sessionToken]);

  const handleAddRow = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await api.post("/policy/ground-truth", {
        ...newRow,
        authority_id: newRow.authority_id || null,
        region: newRow.region || null,
        resolution_note: newRow.resolution_note || null,
      });
      setSuccess(`Saved ground truth rule ${newRow.case_id} to Master CSV.`);
      setNewRow({
        case_id: "",
        description: "",
        category: "Water Supply & Drainage",
        priority: "Medium",
        tier: "TYPE_2_AUTOMATED",
        authority_id: "auth-water",
        region: "",
        resolution_note: "",
      });
      setShowAddRow(false);
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not save Master CSV row."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-lg border border-[#E4E4E7] bg-white p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
            <ShieldCheck size={18} />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-[#18181B]">Policy Gate, Case Memory & Integrations</h3>
            <p className="mt-1 text-sm text-[#52525B]">
              Runtime readiness for stateful LangGraph policy checkpoints, Master CSV ground truth, ChromaDB RAG memory, Langfuse telemetry, and PII-free webhook outbox.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D4D4D8] bg-white px-3 text-xs font-bold text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh Status
          </button>
          {isDistrict && (
            <button
              type="button"
              onClick={() => setShowAddRow((prev) => !prev)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#18181B] px-3 text-xs font-bold text-white hover:bg-[#27272A] cursor-pointer"
            >
              <Plus size={13} />
              {showAddRow ? "Close Rule Form" : "Add Ground Truth Rule"}
            </button>
          )}
        </div>
      </div>

      {error && <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p>}
      {success && <p role="status" className="text-sm font-semibold text-[#047857]">{success}</p>}

      {status && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase text-[#52525B]">
              <Cpu size={14} className="text-[#1D4ED8]" />
              <span>LangGraph Policy Gate</span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-[#18181B]">
              {status.policy_gate.ready ? "Active" : "Degraded"} · {status.policy_gate.checkpoint}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#71717A]">{status.policy_gate.version}</div>
          </div>

          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase text-[#52525B]">
              <FileSpreadsheet size={14} className="text-[#047857]" />
              <span>Master CSV Ground Truth</span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-[#18181B]">
              {status.master_csv.rows} Rule{status.master_csv.rows === 1 ? "" : "s"}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#71717A]">
              Threshold ≥ {Math.round(status.master_csv.threshold * 100)}%
            </div>
          </div>

          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase text-[#52525B]">
              <Database size={14} className="text-[#1D4ED8]" />
              <span>ChromaDB Case Memory</span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-[#18181B]">
              {status.case_memory.ready ? `${status.case_memory.indexed_cases} Indexed` : "Unavailable"}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#71717A]">PII-sanitized precedent store</div>
          </div>

          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
            <div className="flex items-center gap-2 text-xs font-mono uppercase text-[#52525B]">
              <Webhook size={14} className="text-[#B45309]" />
              <span>Telemetry & Outbox</span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-[#18181B]">
              Langfuse: {status.observability_enabled ? "On" : "Off"} · Webhook: {status.dispatch_webhook_configured ? "On" : "Off"}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#71717A]">
              Outbox: {status.webhook_outbox?.pending ?? 0} pending · {status.webhook_outbox?.delivered ?? 0} sent
            </div>
          </div>
        </div>
      )}

      {showAddRow && isDistrict && (
        <form onSubmit={handleAddRow} className="grid grid-cols-1 gap-3 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4 md:grid-cols-3">
          <input
            required
            maxLength={60}
            value={newRow.case_id}
            onChange={(event) => setNewRow({ ...newRow, case_id: event.target.value })}
            placeholder="Case ID (e.g. GT-WATER-01)"
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          />
          <input
            required
            maxLength={100}
            value={newRow.category}
            onChange={(event) => setNewRow({ ...newRow, category: event.target.value })}
            placeholder="Category"
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          />
          <select
            value={newRow.tier}
            onChange={(event) => setNewRow({ ...newRow, tier: event.target.value as typeof newRow.tier })}
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          >
            <option value="TYPE_1_SENSITIVE">TYPE_1_SENSITIVE</option>
            <option value="TYPE_2_AUTOMATED">TYPE_2_AUTOMATED</option>
            <option value="TYPE_3_INVALID">TYPE_3_INVALID</option>
          </select>
          <select
            value={newRow.priority}
            onChange={(event) => setNewRow({ ...newRow, priority: event.target.value as typeof newRow.priority })}
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          >
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
            <option value="None">None</option>
          </select>
          <select
            value={newRow.authority_id}
            onChange={(event) => setNewRow({ ...newRow, authority_id: event.target.value })}
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          >
            <option value="">Default authority</option>
            {authorities.filter((a) => a.active).map((auth) => (
              <option key={auth.id} value={auth.id}>
                Rank #{auth.rank} · {auth.name}
              </option>
            ))}
          </select>
          <input
            maxLength={150}
            value={newRow.region}
            onChange={(event) => setNewRow({ ...newRow, region: event.target.value })}
            placeholder="Region / Ward (optional)"
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B]"
          />
          <input
            required
            minLength={5}
            maxLength={2000}
            value={newRow.description}
            onChange={(event) => setNewRow({ ...newRow, description: event.target.value })}
            placeholder="Canonical grievance description to match against"
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B] md:col-span-3"
          />
          <input
            maxLength={1200}
            value={newRow.resolution_note}
            onChange={(event) => setNewRow({ ...newRow, resolution_note: event.target.value })}
            placeholder="Approved precedent resolution note (optional)"
            className="h-9 rounded-md border border-[#D4D4D8] bg-white px-3 text-sm text-[#18181B] md:col-span-2"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-9 items-center justify-center rounded-md bg-[#18181B] px-4 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving…" : "Save to Master CSV"}
          </button>
        </form>
      )}

      {rows.length > 0 && (
        <div className="border-t border-[#E4E4E7] pt-4">
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#52525B]">
            Configured Master CSV Ground Truth Rules ({rows.length})
          </h4>
          <div className="space-y-1.5 text-xs">
            {rows.slice(0, 8).map((row) => (
              <div key={row.case_id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2">
                <div className="min-w-0">
                  <strong className="font-mono text-[#18181B]">{row.case_id}</strong>{" "}
                  <span className="text-[#1D4ED8] font-semibold">· {row.category}</span>{" "}
                  <span className="text-[#52525B]">— {row.description}</span>
                </div>
                <span className="font-mono text-[11px] font-bold text-[#047857] shrink-0">
                  {row.tier} · {row.priority}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {webhooks.length > 0 && (
        <div className="border-t border-[#E4E4E7] pt-4">
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#52525B]">
            Recent PII-Free Webhook Outbox Events
          </h4>
          <div className="space-y-1.5 text-xs">
            {webhooks.slice(0, 5).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-1.5">
                <span className="font-mono text-[#18181B]">
                  {item.event_type} · {item.idempotency_key}
                </span>
                <span className="font-mono text-[11px] font-bold text-[#52525B]">
                  {item.status} ({item.attempts} attempt{item.attempts === 1 ? "" : "s"})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
