"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock,
  Database,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  Webhook,
  Zap,
} from "lucide-react";

import ClickSpark from "@/components/ClickSpark";
import CountUp from "@/components/CountUp";
import SpotlightCard from "@/components/SpotlightCard";
import { useDebounce } from "@/hooks/use-debounce";
import { extractApiError } from "@/lib/api";
import {
  fetchActionNotifications,
  fetchActionSummary,
  fetchAgentActionLogs,
  fetchWebhookDeliveries,
  sendTestWebhook,
} from "@/lib/grievance-api";
import type {
  ActionSummaryResponse,
  AgentActionLogItem,
  NotificationLogItem,
  WebhookDeliveryItem,
} from "@/lib/grievance-store";

interface AutonomousActionsPanelProps {
  onInspectTicket: (ticketId: string) => void;
  canOverrideWebhook?: boolean;
}

function formatUtcTimestamp(value?: string | null): string {
  if (!value) return "—";
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function actionLabelAndStyle(log: AgentActionLogItem): {
  label: string;
  badgeClass: string;
} {
  if (log.toolName === "update_grievance_state") {
    return {
      label: "DB Update",
      badgeClass: "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]",
    };
  }
  if (log.toolName === "assign_department_and_assignee") {
    return {
      label: "Auto-Assign",
      badgeClass: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
    };
  }
  if (log.toolName === "dispatch_webhook") {
    return {
      label: "Webhook Dispatched",
      badgeClass: "bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]",
    };
  }
  const channel = String(log.argumentsJson?.channel || "").toUpperCase();
  if (channel === "WHATSAPP") {
    return {
      label: "WhatsApp Sent",
      badgeClass: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
    };
  }
  return {
    label: "Email Sent",
    badgeClass: "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]",
  };
}

function statusPillClass(status: string): string {
  const upper = status.toUpperCase();
  if (upper === "SUCCESS" || upper === "DELIVERED") {
    return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
  }
  if (upper === "SIMULATED") {
    return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
  }
  return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
}

export default function AutonomousActionsPanel({
  onInspectTicket,
  canOverrideWebhook = false,
}: AutonomousActionsPanelProps) {
  const [summary, setSummary] = useState<ActionSummaryResponse | null>(null);
  const [logs, setLogs] = useState<AgentActionLogItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationLogItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookDeliveryItem[]>([]);

  const [toolFilter, setToolFilter] = useState<string>("ALL");
  const [channelFilter, setChannelFilter] = useState<string>("ALL");
  const [ticketSearch, setTicketSearch] = useState<string>("");
  const debouncedTicketSearch = useDebounce(ticketSearch, 300);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [customWebhookUrl, setCustomWebhookUrl] = useState<string>("");
  const [testEventType, setTestEventType] = useState<string>("lokvani.webhook.test");
  const [loading, setLoading] = useState<boolean>(true);
  const [probing, setProbing] = useState<boolean>(false);
  const [probeFeedback, setProbeFeedback] = useState<string>("");
  const [error, setError] = useState<string>("");

  const loadAll = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError("");
    const [sumRes, logRes, notifRes, hookRes] = await Promise.all([
      fetchActionSummary({ signal: controller.signal }),
      fetchAgentActionLogs({
        grievanceId: debouncedTicketSearch,
        toolName: toolFilter,
        limit: 25,
        signal: controller.signal,
      }),
      fetchActionNotifications({
        grievanceId: debouncedTicketSearch,
        channel: channelFilter,
        limit: 25,
        signal: controller.signal,
      }),
      fetchWebhookDeliveries({
        grievanceId: debouncedTicketSearch,
        limit: 25,
        signal: controller.signal,
      }),
    ]);
    if (controller.signal.aborted) return;
    setSummary(sumRes);
    setLogs(logRes);
    setNotifications(notifRes);
    setWebhooks(hookRes);
  }, [channelFilter, debouncedTicketSearch, toolFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      loadAll()
        .catch((cause) => {
          if ((cause as { name?: string })?.name === "AbortError" || (cause as { code?: string })?.code === "ERR_CANCELED") {
            return;
          }
          if (active) {
            setError(extractApiError(cause, "Could not load autonomous tool execution logs."));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
      abortControllerRef.current?.abort();
    };
  }, [loadAll]);

  const handleSendTestWebhook = async () => {
    if (probing) return;
    setProbing(true);
    setError("");
    setProbeFeedback("");
    try {
      const result = await sendTestWebhook({
        eventType: testEventType,
        targetUrl: canOverrideWebhook && customWebhookUrl.trim() ? customWebhookUrl.trim() : undefined,
        message: "Live judging test webhook emitted from LokVani Autonomous Actions Desk.",
      });
      setProbeFeedback(
        `${result.message} (${result.executionMs.toFixed(1)} ms · status: ${result.delivery.status}${
          result.delivery.httpStatusCode ? ` · HTTP ${result.delivery.httpStatusCode}` : ""
        }).`
      );
      await loadAll();
    } catch (cause) {
      setError(extractApiError(cause, "Failed to dispatch test webhook."));
    } finally {
      setProbing(false);
    }
  };

  const toolFilterOptions = useMemo(
    () => [
      { key: "ALL", label: "All Tools" },
      { key: "update_grievance_state", label: "DB Update" },
      { key: "assign_department_and_assignee", label: "Auto-Assign" },
      { key: "send_status_notification", label: "Notifications" },
      { key: "dispatch_webhook", label: "Webhooks" },
    ],
    []
  );

  return (
    <div className="space-y-6">
      {/* Header & Refresh Controls */}
      <SpotlightCard
        theme="light"
        spotlightColor="#1D4ED8"
        intensity={0.05}
        className="!rounded-lg !p-5 sm:!p-6 border border-[#E2DED5] !bg-white !shadow-xs"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
              <Zap size={14} />
              <span>Autonomous Backend Execution · LangGraph Side-Effect Orchestrator</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#0B2545]">
              Autonomous Actions &amp; Real-World Dispatch Log
            </h2>
            <p className="text-sm text-[#4B5563]">
              Verifies every tool invoked after the 3-tier LangGraph policy gate: direct PostgreSQL transitions, department &amp; officer assignments (WO-XXXX), simulated Email/WhatsApp receipts, and async httpx webhook deliveries.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="relative w-full sm:w-52">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#71717A]" />
              <input
                type="text"
                value={ticketSearch}
                onChange={(e) => setTicketSearch(e.target.value)}
                placeholder="Filter GRV-000001..."
                aria-label="Filter autonomous logs by grievance ticket ID"
                className="w-full h-10 pl-8 pr-3 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] font-mono text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadAll()
                  .catch((cause) => setError(extractApiError(cause, "Refresh failed.")))
                  .finally(() => setLoading(false));
              }}
              disabled={loading}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-sm font-bold text-[#0B2545] cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>{loading ? "Loading…" : "Refresh Feed"}</span>
            </button>
          </div>
        </div>

        {probeFeedback && (
          <div role="status" className="mt-4 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#047857] flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{probeFeedback}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="mt-4 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#B91C1C]">
            {error}
          </div>
        )}
      </SpotlightCard>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E2DED5] bg-[#E2DED5] gap-px rounded-xl overflow-hidden shadow-xs">
        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#1D4ED8]">
              Autonomous Tool Calls
            </span>
            <Database size={16} className="text-[#1D4ED8]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#0B2545] mt-1.5 tabular-nums">
            <CountUp to={summary?.totalToolExecutions ?? logs.length} duration={0.6} />
          </div>
          <p className="text-xs text-[#4B5563] mt-1">
            Avg latency: {(summary?.avgExecutionMs ?? 0).toFixed(2)} ms
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#047857]">
              Dispatched Notifications
            </span>
            <MessageSquare size={16} className="text-[#047857]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#0B2545] mt-1.5 tabular-nums">
            <CountUp to={summary?.totalNotifications ?? notifications.length} duration={0.6} />
          </div>
          <p className="text-xs text-[#4B5563] mt-1">
            {summary?.simulateNotifications ?? true
              ? "Offline simulation enabled (SIMULATE_NOTIFICATIONS=true)"
              : "Live SMTP / messaging active"}
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#6D28D9]">
              Outbound Webhooks
            </span>
            <Webhook size={16} className="text-[#6D28D9]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#0B2545] mt-1.5 tabular-nums">
            <CountUp to={summary?.totalWebhooks ?? webhooks.length} duration={0.6} />
          </div>
          <p className="text-xs text-[#4B5563] mt-1">
            {summary?.deliveredWebhooks ?? 0} live delivered · {summary?.simulatedWebhooks ?? 0} simulated
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-[#0B2545]">
              Officer Directory
            </span>
            <UserCheck size={16} className="text-[#0B2545]" />
          </div>
          <div className="font-mono text-3xl font-extrabold text-[#0B2545] mt-1.5 tabular-nums">
            <CountUp to={summary?.assigneeDirectoryCount ?? 0} duration={0.6} />
          </div>
          <p className="text-xs text-[#4B5563] mt-1">
            {(summary?.registeredTools?.length ?? 4)} callable tools registered
          </p>
        </div>
      </div>

      {/* Main Two-Column Feed + Simulated Notifications */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Live Tool Execution Feed */}
        <section className="xl:col-span-7 rounded-lg border border-[#E2DED5] bg-white p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-[#0B2545]">
                Live Tool Execution Feed
              </h3>
              <p className="text-xs text-[#4B5563]">
                Immutable receipts written to <code className="font-mono">agent_action_logs</code> on every tool call
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-1">
              {toolFilterOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setToolFilter(opt.key)}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer ${
                    toolFilter === opt.key
                      ? "bg-[#0B2545] text-white"
                      : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
            {logs.map((log) => {
              const badge = actionLabelAndStyle(log);
              return (
                <div
                  key={log.id}
                  className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3.5 space-y-2 hover:border-[#D1CCC0] transition-colors"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${badge.badgeClass}`}>
                        {badge.label}
                      </span>
                      <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${statusPillClass(log.resultStatus)}`}>
                        {log.resultStatus}
                      </span>
                      {log.grievanceId && (
                        <button
                          type="button"
                          onClick={() => log.grievanceId && onInspectTicket(log.grievanceId)}
                          className="font-mono text-xs font-extrabold text-[#1D4ED8] hover:underline cursor-pointer"
                        >
                          {log.grievanceId}
                        </button>
                      )}
                      {log.workOrderId && (
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                          {log.workOrderId}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px] text-[#4B5563]">
                      <span className="inline-flex items-center gap-1 rounded bg-white border border-[#E2DED5] px-2 py-0.5 font-semibold text-[#0B2545]">
                        <Clock size={11} className="text-[#1D4ED8]" />
                        {log.executionMs.toFixed(2)} ms
                      </span>
                    </div>
                  </div>

                  <p className="text-sm font-medium text-[#0B2545]">
                    {log.resultSummary}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#71717A]">
                    <span>
                      fn: <strong className="text-[#4B5563]">{log.toolName}</strong> · actor: {log.actor}
                    </span>
                    <div className="flex items-center gap-2">
                      {log.traceId && (
                        <span className="rounded bg-white border border-[#E2DED5] px-1.5 py-0.5 text-[#1D4ED8]">
                          trace:{log.traceId.slice(0, 10)}
                        </span>
                      )}
                      <span>{formatUtcTimestamp(log.createdAt)}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && logs.length === 0 && (
              <div className="space-y-2.5" aria-label="Loading autonomous logs">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-24 animate-pulse rounded-lg border border-[#E2DED5] bg-[#F7F5F0]" />
                ))}
              </div>
            )}

            {!loading && logs.length === 0 && (
              <div className="rounded-md border border-dashed border-[#D1CCC0] p-8 text-center text-sm text-[#4B5563]">
                No autonomous tool executions recorded yet. Submit a grievance in the Citizen Portal or send a test webhook below to observe live receipts.
              </div>
            )}
          </div>
        </section>

        {/* Right: Simulated Inbox / WhatsApp Preview */}
        <section className="xl:col-span-5 rounded-lg border border-[#E2DED5] bg-white p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-extrabold text-[#0B2545]">
                Simulated Inbox &amp; WhatsApp
              </h3>
              <p className="text-xs text-[#4B5563]">
                Exact citizen &amp; collector alerts saved to <code className="font-mono">notification_logs</code>
              </p>
            </div>
            <div className="inline-flex items-center gap-1 rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-1">
              {(["ALL", "EMAIL", "WHATSAPP"] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${
                    channelFilter === ch
                      ? "bg-[#1D4ED8] text-white"
                      : "text-[#4B5563] hover:bg-white hover:text-[#0B2545]"
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
            {notifications.map((item) => {
              const isWa = item.channel === "WHATSAPP";
              return (
                <div
                  key={item.id}
                  className={`rounded-lg border p-3.5 space-y-2 ${
                    isWa
                      ? "border-[#A7F3D0] bg-[#ECFDF5]/60"
                      : "border-[#BFDBFE] bg-[#EFF6FF]/50"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {isWa ? (
                        <MessageSquare size={14} className="text-[#047857]" />
                      ) : (
                        <Mail size={14} className="text-[#1D4ED8]" />
                      )}
                      <span className="font-mono text-xs font-extrabold text-[#0B2545]">
                        {item.channel}
                      </span>
                      {item.recipientRole && (
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-[#E2DED5] text-[#4B5563]">
                          {item.recipientRole}
                        </span>
                      )}
                    </div>
                    <span className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${statusPillClass(item.deliveryStatus)}`}>
                      {item.deliveryStatus}
                    </span>
                  </div>

                  <div className="text-xs font-mono text-[#4B5563] truncate">
                    To: <strong className="text-[#0B2545]">{item.recipient}</strong>
                  </div>
                  {item.subject && (
                    <div className="text-xs font-bold text-[#0B2545]">
                      {item.subject}
                    </div>
                  )}
                  <p className="rounded bg-white border border-[#E2DED5] px-3 py-2 text-xs text-[#0B2545] leading-relaxed">
                    {item.messagePreview}
                  </p>

                  <div className="flex items-center justify-between text-[11px] font-mono text-[#71717A]">
                    {item.grievanceId ? (
                      <button
                        type="button"
                        onClick={() => item.grievanceId && onInspectTicket(item.grievanceId)}
                        className="font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        {item.grievanceId}
                      </button>
                    ) : (
                      <span>System Broadcast</span>
                    )}
                    <span>{formatUtcTimestamp(item.createdAt)}</span>
                  </div>
                </div>
              );
            })}

            {!loading && notifications.length === 0 && (
              <div className="rounded-md border border-dashed border-[#D1CCC0] p-8 text-center text-sm text-[#4B5563]">
                No Email or WhatsApp notifications dispatched yet.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Webhook Monitor & Live Connectivity Tester */}
      <section className="rounded-lg border border-[#E2DED5] bg-white p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E2DED5] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Webhook size={16} className="text-[#6D28D9]" />
              <h3 className="text-lg font-extrabold text-[#0B2545]">
                Webhook Monitor (n8n · Zapier · webhook.site)
              </h3>
              <span
                className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded border ${
                  summary?.webhookConfigured
                    ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                    : "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]"
                }`}
              >
                {summary?.webhookConfigured
                  ? `LIVE TARGET: ${summary.webhookTargetPreview}`
                  : "OFFLINE SIMULATION MODE (WEBHOOK_URL UNSET)"}
              </span>
            </div>
            <p className="text-xs text-[#4B5563]">
              Asynchronous <code className="font-mono">httpx</code> POST with 5s timeout, HMAC-SHA256 signature header, and automatic local receipt fallback so grievance submission never stalls offline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Test webhook event type"
              value={testEventType}
              onChange={(e) => setTestEventType(e.target.value)}
              className="h-10 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 font-mono text-xs font-bold text-[#0B2545]"
            >
              <option value="lokvani.webhook.test">lokvani.webhook.test</option>
              <option value="ticket.assigned">ticket.assigned</option>
              <option value="tier1.human_review_locked">tier1.human_review_locked</option>
            </select>

            {canOverrideWebhook && (
              <input
                type="url"
                value={customWebhookUrl}
                onChange={(e) => setCustomWebhookUrl(e.target.value)}
                placeholder="Optional https://webhook.site/... or http://localhost:..."
                aria-label="Optional external webhook receiver URL"
                className="h-10 w-64 rounded-md border border-[#D1CCC0] bg-[#F7F5F0] px-3 font-mono text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            )}

            <ClickSpark sparkColor="#6D28D9" sparkCount={8} sparkSize={9}>
              <button
                type="button"
                onClick={handleSendTestWebhook}
                disabled={probing}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                <Send size={14} />
                <span>{probing ? "Sending…" : "Send Test Webhook"}</span>
              </button>
            </ClickSpark>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
          {webhooks.map((wh) => (
            <div
              key={wh.id}
              className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold text-[#6D28D9] bg-[#F5F3FF] border border-[#DDD6FE] px-2 py-0.5 rounded">
                    {wh.eventType}
                  </span>
                  <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${statusPillClass(wh.status)}`}>
                    {wh.status}
                    {wh.httpStatusCode ? ` · HTTP ${wh.httpStatusCode}` : ""}
                  </span>
                  {wh.grievanceId && (
                    <button
                      type="button"
                      onClick={() => wh.grievanceId && onInspectTicket(wh.grievanceId)}
                      className="font-mono text-xs font-bold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {wh.grievanceId}
                    </button>
                  )}
                </div>
                <span className="font-mono text-[11px] text-[#71717A] inline-flex items-center gap-1">
                  <Activity size={11} />
                  {wh.executionMs.toFixed(2)} ms
                </span>
              </div>

              <div className="font-mono text-[11px] text-[#4B5563] truncate">
                Target: <strong className="text-[#0B2545]">{wh.targetUrl}</strong>
              </div>
              {wh.responsePreview && (
                <div className="text-xs text-[#4B5563]">
                  Response: <span className="font-medium text-[#0B2545]">{wh.responsePreview}</span>
                </div>
              )}
              <pre className="max-h-32 overflow-auto rounded border border-[#E2DED5] bg-white p-2.5 font-mono text-[11px] text-[#0B2545] leading-snug">
                {JSON.stringify(wh.payloadJson, null, 2)}
              </pre>
              <div className="text-right font-mono text-[10px] text-[#71717A]">
                {formatUtcTimestamp(wh.createdAt)}
              </div>
            </div>
          ))}

          {!loading && webhooks.length === 0 && (
            <div className="lg:col-span-2 rounded-md border border-dashed border-[#D1CCC0] p-8 text-center text-sm text-[#4B5563]">
              No webhook deliveries captured yet. Click <strong>Send Test Webhook</strong> above to test live JSON webhook dispatch.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
