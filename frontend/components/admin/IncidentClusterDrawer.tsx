"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  GitMerge,
  Layers,
  MapPin,
  RefreshCw,
  Wrench,
  X,
} from "lucide-react";

import SectionDropdown from "@/components/ui/SectionDropdown";
import { extractApiError } from "@/lib/api";
import { useAdminSession } from "@/lib/admin-auth";
import { fetchIncidentDetail, updateIncidentStatus } from "@/lib/grievance-api";
import { formatCivicDate, type RootIncidentDetail } from "@/lib/grievance-store";

interface IncidentClusterDrawerProps {
  rootIncidentId: string | null;
  onClose: () => void;
  onInspectTicket: (ticketId: string) => void;
  onClusterUpdated: () => Promise<unknown>;
}

const INCIDENT_STATUS_STEPS = [
  { value: "OPEN", label: "OPEN (Pending)" },
  { value: "IN_PROGRESS", label: "IN_PROGRESS" },
  { value: "RESOLVED", label: "RESOLVED" },
] as const;

export default function IncidentClusterDrawer({
  rootIncidentId,
  onClose,
  onInspectTicket,
  onClusterUpdated,
}: IncidentClusterDrawerProps) {
  if (!rootIncidentId) return null;
  return (
    <IncidentClusterDrawerBody
      key={rootIncidentId}
      rootIncidentId={rootIncidentId}
      onClose={onClose}
      onInspectTicket={onInspectTicket}
      onClusterUpdated={onClusterUpdated}
    />
  );
}

function IncidentClusterDrawerBody({
  rootIncidentId,
  onClose,
  onInspectTicket,
  onClusterUpdated,
}: {
  rootIncidentId: string;
  onClose: () => void;
  onInspectTicket: (ticketId: string) => void;
  onClusterUpdated: () => Promise<unknown>;
}) {
  const session = useAdminSession();
  const isDistrict = (session?.level ?? "DISTRICT") === "DISTRICT";
  const [detail, setDetail] = useState<RootIncidentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let active = true;
    fetchIncidentDetail(rootIncidentId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((cause) => {
        if (active) setError(extractApiError(cause, "Could not load linked incident reports."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [rootIncidentId]);

  const handleFanOutStatus = async (nextStatus: string) => {
    if (updating) return;
    setError("");
    setFeedback("");
    setUpdating(true);
    try {
      const updated = await updateIncidentStatus(
        rootIncidentId,
        nextStatus,
        resolutionNote.trim() || undefined
      );
      setDetail(updated);
      setFeedback(
        `Propagated ${updated.status} across all ${updated.linkedReportsCount} linked citizen reports.`
      );
      await onClusterUpdated();
    } catch (cause) {
      setError(extractApiError(cause, "Could not propagate incident status update."));
    } finally {
      setUpdating(false);
    }
  };

  const statusTone =
    detail?.status === "RESOLVED"
      ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
      : detail?.status === "IN_PROGRESS"
      ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
      : "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="incident-drawer-title"
      className="fixed inset-0 z-50 bg-[#0B2545]/55 flex items-center justify-end p-0 sm:p-4"
    >
      <div className="w-full max-w-3xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-lg bg-white border border-[#E2DED5] flex flex-col overflow-hidden shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DED5] px-4 sm:px-6 py-4 bg-[#F7F5F0]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-sm font-extrabold text-[#0B2545]">
                <GitMerge size={15} className="text-[#1D4ED8]" />
                {detail?.rootIncidentId || rootIncidentId}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                <Layers size={12} />
                {detail?.linkedReportsCount ?? "..."} Reports Linked
              </span>
              {detail && (
                <span className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${statusTone}`}>
                  {detail.status}
                </span>
              )}
              {detail?.workOrder.workOrderId && (
                <span className="inline-flex items-center gap-1 font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border border-[#E2DED5] text-[#0B2545]">
                  <Wrench size={12} className="text-[#047857]" />
                  {detail.workOrder.workOrderId}
                </span>
              )}
            </div>
            <h2 id="incident-drawer-title" className="text-lg font-extrabold text-[#0B2545] mt-1">
              Root Incident Cluster & Linked Citizen Reports
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close cluster drawer"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D1CCC0] bg-white text-[#4B5563] hover:text-[#0B2545] cursor-pointer"
          >
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 text-sm">
          {error && (
            <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#B91C1C]">
              {error}
            </div>
          )}
          {feedback && (
            <div role="status" className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#047857] flex items-center gap-2">
              <CheckCircle2 size={15} />
              <span>{feedback}</span>
            </div>
          )}

          {loading && !detail ? (
            <div className="flex items-center justify-center py-12 font-mono text-xs text-[#4B5563] gap-2">
              <RefreshCw size={15} className="animate-spin text-[#1D4ED8]" />
              <span>Loading Root Incident cluster…</span>
            </div>
          ) : detail ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3">
                  <span className="font-mono uppercase text-[10px] text-[#71717A] block">
                    Category & Ward
                  </span>
                  <span className="font-bold text-[#0B2545] block mt-0.5">
                    {detail.category || "Civic Issue"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#4B5563] mt-0.5">
                    <MapPin size={12} className="text-[#1D4ED8]" />
                    {detail.ward || "Location logged"}
                  </span>
                </div>
                <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3">
                  <span className="font-mono uppercase text-[10px] text-[#71717A] block">
                    Assigned Desk / Work Order
                  </span>
                  <span className="font-bold text-[#0B2545] block mt-0.5">
                    {detail.workOrder.authorityName || "District Authority"}
                  </span>
                  <span className="font-mono text-[#1D4ED8] mt-0.5 block">
                    {detail.workOrder.workOrderId || "Manual SLA Review"} · {detail.workOrder.slaEta || "Active"}
                  </span>
                </div>
                <div className="rounded-md border border-[#E2DED5] bg-[#F7F5F0] p-3">
                  <span className="font-mono uppercase text-[10px] text-[#71717A] block">
                    Cluster Timeline
                  </span>
                  <span className="font-semibold text-[#0B2545] block mt-0.5">
                    Opened: {formatCivicDate(detail.createdAt)}
                  </span>
                  <span className="text-[#4B5563] block mt-0.5">
                    Updated: {formatCivicDate(detail.updatedAt)}
                  </span>
                </div>
              </div>

              {/* Fan-out status control */}
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-[#0B2545]">
                      Cluster Status Fan-Out Propagation
                    </h3>
                    <p className="text-xs text-[#4B5563]">
                      Updating the incident automatically notifies and updates all{" "}
                      <strong>{detail.linkedReportsCount}</strong> linked citizen tickets individually.
                    </p>
                  </div>
                </div>
                <input
                  type="text"
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="Optional officer / field crew update or resolution note..."
                  className="w-full h-9 px-3 rounded-md border border-[#BFDBFE] bg-white text-xs text-[#0B2545] focus:border-[#1D4ED8] focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {INCIDENT_STATUS_STEPS.map((step) => {
                    const active = detail.status === step.value;
                    const blockedByRole = step.value === "RESOLVED" && !isDistrict;
                    return (
                      <button
                        key={step.value}
                        type="button"
                        disabled={updating || blockedByRole}
                        title={
                          blockedByRole
                            ? "Only the District Authority (Rank #1) can resolve or close an incident cluster."
                            : undefined
                        }
                        onClick={() => handleFanOutStatus(step.value)}
                        className={`h-9 px-3.5 rounded-md text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          active
                            ? "bg-[#0B2545] text-white border-[#0B2545]"
                            : "bg-white text-[#0B2545] border-[#D1CCC0] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                        }`}
                      >
                        {updating
                          ? "Updating…"
                          : blockedByRole
                          ? `Set ${step.label} (District only)`
                          : `Set ${step.label}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Linked Citizen Grievances dropdown */}
              <SectionDropdown
                defaultOpen={true}
                icon={<Layers size={15} className="text-[#1D4ED8]" />}
                title={`Individual Citizen Grievances in Cluster (${detail.linkedGrievances.length})`}
                subtitle="Zero silent drops — each citizen ticket ID tracks separately."
                badge={
                  <span className="px-2 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[10px] font-bold text-[#1D4ED8]">
                    {detail.linkedGrievances.length} Reports
                  </span>
                }
                contentClassName="p-0"
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-[#F7F5F0] border-b border-[#E2DED5] font-mono text-[11px] uppercase text-[#4B5563]">
                      <tr>
                        <th className="py-2.5 px-3">Ticket ID</th>
                        <th className="py-2.5 px-3">Similarity</th>
                        <th className="py-2.5 px-3">Distance</th>
                        <th className="py-2.5 px-3">Time Delta</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2DED5]">
                      {detail.linkedGrievances.map((member) => (
                        <tr key={member.grievanceId} className="hover:bg-[#F7F5F0]">
                          <td className="py-3 px-3 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-[#0B2545]">
                                {member.grievanceId}
                              </span>
                              <span
                                className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                  member.isRoot
                                    ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
                                    : "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]"
                                }`}
                              >
                                {member.isRoot ? "ROOT" : "LINKED"}
                              </span>
                            </div>
                            <p className="text-[#4B5563] line-clamp-2 max-w-xs mt-1">
                              {member.description}
                            </p>
                          </td>
                          <td className="py-3 px-3 font-mono font-semibold text-[#1D4ED8] align-top">
                            {typeof member.semanticScore === "number"
                              ? `${(member.semanticScore * 100).toFixed(1)}%`
                              : "—"}
                          </td>
                          <td className="py-3 px-3 font-mono text-[#0B2545] align-top">
                            {member.isRoot
                              ? "0.00 km (origin)"
                              : member.distanceKm !== null && member.distanceKm !== undefined
                              ? `${member.distanceKm.toFixed(2)} km`
                              : "Ward match"}
                          </td>
                          <td className="py-3 px-3 font-mono text-[#4B5563] align-top">
                            {member.isRoot
                              ? "0.0h"
                              : typeof member.hoursApart === "number"
                              ? `${member.hoursApart.toFixed(1)}h apart`
                              : "—"}
                          </td>
                          <td className="py-3 px-3 align-top">
                            <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded border border-[#E2DED5] bg-white text-[#0B2545] whitespace-nowrap">
                              {member.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right align-top">
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onInspectTicket(member.grievanceId);
                              }}
                              className="h-7 px-2.5 rounded border border-[#D1CCC0] bg-white hover:bg-[#0B2545] hover:text-white font-semibold text-[#0B2545] cursor-pointer transition-colors whitespace-nowrap"
                            >
                              Inspect Ticket
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionDropdown>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
