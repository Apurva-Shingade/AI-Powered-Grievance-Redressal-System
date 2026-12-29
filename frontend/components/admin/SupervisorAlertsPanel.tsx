"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Check, RefreshCw } from "lucide-react";

import api, { extractApiError } from "@/lib/api";
import { useAdminSession } from "@/lib/admin-auth";

interface SupervisorAlert {
  id: number;
  ticket_id: string;
  alert_type: string;
  threshold_percent: number;
  authority_name?: string | null;
  category?: string | null;
  status: "OPEN" | "ACKNOWLEDGED" | "CLOSED";
  sla_due_at?: string | null;
  created_at: string;
}

function parseUtcDate(value?: string | null): string {
  if (!value) return "";
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function SupervisorAlertsPanel() {
  const session = useAdminSession();
  const sessionToken = session?.token;
  const [alerts, setAlerts] = useState<SupervisorAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);

  const load = useCallback(async () => {
    const response = await api.get<SupervisorAlert[]>("/grievance/sla-alerts", { params: { limit: 30 } });
    setAlerts(response.data);
  }, []);

  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      load()
        .catch((cause) => {
          if (active) {
            setError(extractApiError(cause, "Could not load supervisor alerts."));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    const timer = window.setInterval(() => {
      load().catch((cause) => {
        if (active) {
          setError(extractApiError(cause, "Could not refresh supervisor alerts."));
        }
      });
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [load, sessionToken]);

  const acknowledge = async (id: number) => {
    setPendingId(id);
    setError("");
    try {
      await api.patch(`/grievance/sla-alerts/${id}/acknowledge`);
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not acknowledge this alert."));
    } finally {
      setPendingId(null);
    }
  };

  const scanNow = async () => {
    setScanning(true);
    setError("");
    try {
      await api.post("/grievance/sla-alerts/scan");
      await load();
    } catch (cause) {
      setError(extractApiError(cause, "Could not run SLA pre-breach scan."));
    } finally {
      setScanning(false);
    }
  };

  if (loading && !alerts.length && !error) {
    return (
      <section aria-label="Loading supervisor SLA alerts" className="rounded-lg border border-[#E2DED5] bg-white p-4">
        <div className="h-14 animate-pulse rounded-md bg-[#F7F5F0]" />
      </section>
    );
  }
  return (
    <section aria-label="Supervisor SLA alerts" className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[#92400E]">
        <div className="flex items-center gap-2">
          <BellRing size={17} />
          <h2 className="text-sm font-extrabold">SLA pre-breach supervisor alerts</h2>
        </div>
        <button
          type="button"
          disabled={scanning}
          onClick={scanNow}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-white px-2.5 text-xs font-bold text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw size={12} className={scanning ? "animate-spin" : ""} />
          {scanning ? "Scanning…" : "Scan SLA Now"}
        </button>
      </div>
      {error && <p role="alert" className="mb-2 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <div className="space-y-2">
        {alerts.length === 0 && !error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#FDE68A] bg-white px-3.5 py-2.5 text-xs text-[#4B5563]">
            <span>All SLA timers are currently within threshold.</span>
            <button
              type="button"
              disabled={scanning}
              onClick={scanNow}
              className="font-bold text-[#92400E] hover:underline cursor-pointer"
            >
              Run manual scan
            </button>
          </div>
        ) : (
          alerts.map((alert) => (
          <div key={alert.id} className="flex flex-col gap-2 rounded-md border border-[#FDE68A] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-[#0B2545]">
              <strong>{alert.ticket_id}</strong> · {alert.category || "Grievance"} · {alert.threshold_percent}% SLA elapsed
              <div className="mt-0.5 text-xs text-[#71717A]">
                {alert.authority_name || "Assigned authority"}
                {alert.sla_due_at ? ` · due ${parseUtcDate(alert.sla_due_at)}` : ""}
              </div>
            </div>
            {alert.status === "OPEN" ? (
              <button type="button" disabled={pendingId === alert.id} onClick={() => acknowledge(alert.id)} className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#D1CCC0] px-3 text-xs font-bold text-[#0B2545] disabled:opacity-50 cursor-pointer">
                <Check size={13} />{pendingId === alert.id ? "Saving…" : "Acknowledge"}
              </button>
            ) : <span className="text-xs font-bold text-[#047857]">{alert.status === "CLOSED" ? "Closed" : "Acknowledged"}</span>}
          </div>
        ))
        )}
      </div>
    </section>
  );
}
