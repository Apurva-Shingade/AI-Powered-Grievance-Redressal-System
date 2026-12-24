"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  MapPin,
  NotePencil,
  Robot,
  ShieldWarning,
  Warning,
} from "@phosphor-icons/react";

import Navbar from "@/components/Navbar";
import CitizenAuthGate from "@/components/CitizenAuthGate";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import RotatingText from "@/components/RotatingText";
import CountUp from "@/components/CountUp";
import AnimatedList, { type AnimatedListItem } from "@/components/AnimatedList";
import { extractApiError } from "@/lib/api";
import { useAuthSession } from "@/lib/auth-session";
import { fetchMyGrievances, reopenGrievance, replaceCachedGrievance } from "@/lib/grievance-api";
import {
  useGrievancesStore,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

type StatusTab = "PENDING" | "ALL" | "ESCALATED" | "RESOLVED";

const STATUS_TABS: { key: StatusTab; label: string }[] = [
  { key: "PENDING", label: "Pending & Active" },
  { key: "ALL", label: "All Grievances" },
  { key: "ESCALATED", label: "Escalated (Rank 1)" },
  { key: "RESOLVED", label: "Resolved" },
];

export default function CitizenDashboardWorkspace() {
  const session = useAuthSession();
  const sessionToken = session?.token;
  const sessionRole = session?.role;
  const grievances = useGrievancesStore();
  const [statusTab, setStatusTab] = useState<StatusTab>("PENDING");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const pageSize = 10;

  useEffect(() => {
    if (!sessionToken || sessionRole !== "user") return;
    fetchMyGrievances().catch((requestError) => {
      setDashboardError(extractApiError(requestError, "Could not load your grievances from the server."));
    });
  }, [sessionToken, sessionRole]);

  const isPendingTicket = (g: SimulatedGrievance) =>
    g.status !== "Resolved" && g.status !== "RESOLVED";

  const counts = useMemo(
    () => ({
      pending: grievances.filter(isPendingTicket).length,
      escalated: grievances.filter(
        (g) =>
          g.status === "Escalated to Rank #1" ||
          g.status === "Transferred" ||
          g.status === "HUMAN_REVIEW"
      ).length,
      automated: grievances.filter(
        (g) =>
          g.status === "AI Auto-Dispatched" ||
          g.status === "In Progress" ||
          g.status === "ASSIGNED" ||
          g.status === "IN_PROGRESS"
      ).length,
      resolved: grievances.filter(
        (g) => g.status === "Resolved" || g.status === "RESOLVED"
      ).length,
    }),
    [grievances]
  );

  const filteredGrievances = useMemo(() => {
    if (statusTab === "PENDING") return grievances.filter(isPendingTicket);
    if (statusTab === "ESCALATED") {
      return grievances.filter(
        (g) =>
          g.status === "Escalated to Rank #1" ||
          g.status === "Transferred" ||
          g.status === "HUMAN_REVIEW"
      );
    }
    if (statusTab === "RESOLVED") {
      return grievances.filter(
        (g) => g.status === "Resolved" || g.status === "RESOLVED"
      );
    }
    return grievances;
  }, [grievances, statusTab]);

  const pageCount = Math.max(1, Math.ceil(filteredGrievances.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pagedGrievances = useMemo(
    () => filteredGrievances.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [filteredGrievances, safePage, pageSize]
  );

  const selectedGrievance = useMemo(
    () =>
      pagedGrievances.find((g) => g.id === selectedId) ??
      pagedGrievances[0] ??
      null,
    [pagedGrievances, selectedId]
  );

  const listItems: AnimatedListItem[] = useMemo(
    () =>
      pagedGrievances.map((g) => ({
        id: g.id,
        title: `${g.id} · ${g.title}`,
        description: `${g.ward} • ${g.assignedAuthorityName}`,
        meta: g.status,
      })),
    [pagedGrievances]
  );

  const getBadgeStyle = (g: SimulatedGrievance) => {
    if (g.status === "Resolved" || g.status === "RESOLVED") {
      return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
    }
    if (g.tier === "TYPE_1_SENSITIVE") {
      return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
    }
    if (g.tier === "TYPE_2_AUTOMATED") {
      return "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]";
    }
    return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
  };

  const handleDisputeReopen = async (grievanceId: string) => {
    if (reopeningId) return;
    const grievance = grievances.find((item) => item.id === grievanceId);
    if (!grievance) return;
    setDashboardError("");
    setReopeningId(grievanceId);
    try {
      const updated = await reopenGrievance(grievance.numericId);
      replaceCachedGrievance(updated);
    } catch (requestError) {
      setDashboardError(extractApiError(requestError, "Could not reopen this grievance. Please try again."));
    } finally {
      setReopeningId(null);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#FAFAFA] text-[#18181B] overflow-x-clip">
      <Navbar />

      <CitizenAuthGate
        pageTitle="Sign in to view your pending grievances"
        pageSubtitle="Access your Citizen Dashboard to check pending resolution statuses, assigned department ranks, and SLA updates."
      >
        {dashboardError && (
          <div role="alert" className="mx-auto max-w-7xl px-4 pt-4 text-sm font-semibold text-[#B91C1C]">
            {dashboardError}
          </div>
        )}
        <section className="relative border-b border-[#E4E4E7] bg-white overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-45">
            <DotGrid
              dotSize={3}
              gap={26}
              baseColor="#D4D4D8"
              activeColor="#1D4ED8"
              opacity={0.65}
              fade={0.5}
              mouseInteraction
              clickShock={false}
            />
          </div>

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-28 pb-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center gap-3 font-mono caption-3 uppercase text-[#1D4ED8]">
                <span className="inline-block h-px w-6 bg-[#18181B]" />
                <span>Citizen Dashboard · Welcome, {session?.name ?? "Resident"}</span>
              </div>

              <SplitText
                text="Pending Grievance Status"
                tag="h1"
                trigger="load"
                splitType="words"
                effect="rise"
                delay={20}
                duration={0.45}
                textAlign="left"
                className="heading-2 text-[#18181B]"
              />

              <div className="flex flex-wrap items-center gap-2 title-3 text-[#18181B]">
                <span>Tracking live across</span>
                <RotatingText
                  texts={[
                    `${counts.pending} Pending Municipal Tickets`,
                    "Rank 1 Collectorate Reviews",
                    "Automated Field Work Orders",
                  ]}
                  effect="slide"
                  rotationInterval={2600}
                  highlight
                  highlightColor="#EFF6FF"
                  mainClassName="title-4 text-[#1D4ED8] rounded-md border border-[#E4E4E7]"
                />
              </div>
            </div>

            <Link
              href="/user/complaint"
              className="self-start lg:self-end inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white button-md transition-colors"
            >
              <NotePencil size={17} weight="regular" />
              <span>File New Complaint</span>
              <ArrowRight size={16} weight="regular" />
            </Link>
          </div>
        </section>

        <main className="max-w-7xl mx-auto px-4 sm:px-8 py-10 space-y-8">
          {/* 4-Column Status KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E4E4E7] bg-[#E4E4E7] gap-px rounded-xl overflow-hidden shadow-xs">
            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#B45309]">
                Pending Action
              </span>
              <div className="font-mono heading-3 text-[#B45309] mt-1 tabular-nums">
                <CountUp to={counts.pending} duration={0.8} />
              </div>
              <p className="body-6 text-[#52525B] mt-1">Open & active grievances</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#B91C1C]">
                Rank 1 / Transferred
              </span>
              <div className="font-mono heading-3 text-[#B91C1C] mt-1 tabular-nums">
                <CountUp to={counts.escalated} duration={0.8} />
              </div>
              <p className="body-6 text-[#52525B] mt-1">Under senior review</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#1D4ED8]">
                Work Orders Active
              </span>
              <div className="font-mono heading-3 text-[#1D4ED8] mt-1 tabular-nums">
                <CountUp to={counts.automated} duration={0.8} />
              </div>
              <p className="body-6 text-[#52525B] mt-1">Field crews assigned</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#047857]">
                Resolved
              </span>
              <div className="font-mono heading-3 text-[#047857] mt-1 tabular-nums">
                <CountUp to={counts.resolved} duration={0.8} />
              </div>
              <p className="body-6 text-[#52525B] mt-1">Completed & verified</p>
            </div>
          </div>

          <section className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="heading-4 text-[#18181B]">Your Grievance Status Queue</h2>
                <p className="body-6 text-[#52525B] mt-0.5">
                  Select any complaint card on the left to inspect its live SLA status and AI triage plan
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#D4D4D8] bg-white p-1">
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setStatusTab(tab.key);
                      setPage(0);
                    }}
                    className={`px-3.5 py-2 rounded-lg button-sm transition-colors cursor-pointer ${
                      statusTab === tab.key
                        ? "bg-[#18181B] text-white"
                        : "text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                {listItems.length > 0 ? (
                  <AnimatedList
                    items={listItems}
                    theme="light"
                    frame={false}
                    width="100%"
                    maxHeight={500}
                    gap={10}
                    radius={10}
                    accentColor="#1D4ED8"
                    onItemSelect={(_, index) => {
                      const picked = pagedGrievances[index];
                      if (picked) setSelectedId(picked.id);
                    }}
                    renderItem={(_, index, isSelected) => {
                      const g = pagedGrievances[index];
                      if (!g) return null;
                      return (
                        <div
                          className={`rounded-xl border p-4 sm:p-5 transition-colors bg-white ${
                            isSelected || selectedGrievance?.id === g.id
                              ? "border-[#1D4ED8] ring-1 ring-[#1D4ED8]"
                              : "border-[#E4E4E7] hover:border-[#D4D4D8]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-2 caption-3">
                              <span className="font-mono text-[#18181B]">{g.id}</span>
                              <span className="text-[#D4D4D8]">/</span>
                              <span className="text-[#1D4ED8]">{g.category}</span>
                            </div>
                            <span
                              className={`font-mono caption-3 px-2.5 py-0.5 rounded-md border ${getBadgeStyle(
                                g
                              )}`}
                            >
                              {g.status}
                            </span>
                          </div>

                          <p className="title-2 text-[#18181B] line-clamp-1">{g.title}</p>

                          {(g.isGrouped || (g.linkedReportsCount ?? g.incidentMemberCount ?? 1) > 1) &&
                            g.rootIncidentId && (
                              <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8]">
                                <span className="font-mono font-bold">{g.rootIncidentId}</span>
                                <span>
                                  ({g.linkedReportsCount ?? g.incidentMemberCount ?? 2} reports in area)
                                </span>
                              </div>
                            )}

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 body-6 text-[#52525B]">
                            <span className="inline-flex items-center gap-1.5">
                              <MapPin size={14} weight="regular" className="text-[#1D4ED8]" />
                              {g.ward}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono caption-4 text-[#18181B]">
                              <Clock size={13} weight="regular" className="text-[#047857]" />
                              {g.slaEta}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                ) : (
                  <div className="rounded-xl border border-[#E4E4E7] bg-white p-8 text-center space-y-3">
                    <p className="body-3 text-[#52525B]">
                      No grievances match this status filter.
                    </p>
                    <Link
                      href="/user/complaint"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#18181B] text-white button-sm"
                    >
                      <NotePencil size={15} weight="regular" />
                      <span>File a New Complaint</span>
                    </Link>
                  </div>
                )}
                {filteredGrievances.length > pageSize && (
                  <div className="mt-3 flex items-center justify-between rounded-lg border border-[#E4E4E7] bg-white px-4 py-2.5 text-xs font-mono text-[#52525B]">
                    <span>
                      Page {safePage + 1} of {pageCount} ({filteredGrievances.length} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        className="px-2.5 py-1 rounded border border-[#D4D4D8] bg-white text-[#18181B] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= pageCount - 1}
                        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                        className="px-2.5 py-1 rounded border border-[#D4D4D8] bg-white text-[#18181B] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5">
                {selectedGrievance && (
                  <div className="rounded-xl bg-white border border-[#E4E4E7] p-6 space-y-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3.5">
                      <div>
                        <span className="font-mono caption-3 text-[#1D4ED8]">
                          {selectedGrievance.id} · {selectedGrievance.tierLabel}
                        </span>
                        <h3 className="heading-5 text-[#18181B] mt-0.5">
                          {selectedGrievance.category}
                        </h3>
                      </div>
                      <span
                        className={`font-mono caption-3 px-2.5 py-1 rounded-md border ${getBadgeStyle(
                          selectedGrievance
                        )}`}
                      >
                        {selectedGrievance.status}
                      </span>
                    </div>

                    <p className="body-3 text-[#52525B]">{selectedGrievance.description}</p>
                    {(selectedGrievance.isGrouped ||
                      (selectedGrievance.linkedReportsCount ?? selectedGrievance.incidentMemberCount ?? 1) > 1 ||
                      (selectedGrievance.incidentRootGrievanceId &&
                        selectedGrievance.incidentRootGrievanceId !== selectedGrievance.numericId)) && (
                      <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-medium text-[#1D4ED8] space-y-1">
                        <div>
                          Linked to Active Incident{" "}
                          <span className="font-mono font-bold">
                            {selectedGrievance.rootIncidentId ||
                              `GRV-${String(selectedGrievance.incidentRootGrievanceId).padStart(6, "0")}`}
                          </span>{" "}
                          (
                          {selectedGrievance.linkedReportsCount ??
                            selectedGrievance.incidentMemberCount ??
                            2}{" "}
                          reports in your area — you will receive all updates individually).
                        </div>
                        {selectedGrievance.matchMetadata && (
                          <div className="font-mono text-[11px] text-[#1E40AF]">
                            Semantic match: {Math.round(selectedGrievance.matchMetadata.semanticScore * 100)}%
                            {selectedGrievance.matchMetadata.distanceKm !== null
                              ? ` · Distance: ${selectedGrievance.matchMetadata.distanceKm.toFixed(2)} km`
                              : " · Ward-level proximity"}
                            {` · ${selectedGrievance.matchMetadata.hoursApart.toFixed(1)}h apart`}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="rounded-lg bg-[#FAFAFA] border border-[#E4E4E7] p-4 space-y-2.5 body-6">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#52525B]">Assigned Desk</span>
                        <span className="font-semibold text-[#18181B] text-right">
                          {selectedGrievance.assignedRank > 0
                            ? `Rank #${selectedGrievance.assignedRank} · `
                            : ""}
                          {selectedGrievance.assignedAuthorityName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#52525B]">Location Pin</span>
                        <span className="font-mono caption-3 text-[#1D4ED8]">
                          {selectedGrievance.latitude.toFixed(4)}° N,{" "}
                          {selectedGrievance.longitude.toFixed(4)}° E
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#52525B]">Target SLA</span>
                        <span className="font-semibold text-[#047857]">
                          {selectedGrievance.slaEta}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-4 space-y-1.5">
                      <div className="flex items-center gap-2 title-4 text-[#18181B]">
                        {selectedGrievance.tier === "TYPE_1_SENSITIVE" ? (
                          <ShieldWarning size={16} weight="regular" className="text-[#B91C1C]" />
                        ) : selectedGrievance.tier === "TYPE_2_AUTOMATED" ? (
                          <Robot size={16} weight="regular" className="text-[#047857]" />
                        ) : (
                          <Warning size={16} weight="regular" className="text-[#B45309]" />
                        )}
                        <span>AI Decision & Field Action Plan</span>
                      </div>
                      <p className="body-6 text-[#18181B] whitespace-pre-line">
                        {selectedGrievance.actionPlan}
                      </p>
                    </div>

                    {selectedGrievance.transferHistory.length > 0 && (
                      <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-2">
                        <div className="flex items-center gap-1.5 title-4 text-[#047857]">
                          <CheckCircle size={15} weight="regular" />
                          <span>Authority Transfer Log</span>
                        </div>
                        {selectedGrievance.transferHistory.map((tr, i) => (
                          <div key={i} className="body-6 text-[#18181B]">
                            Moved from <strong>{tr.from}</strong> → <strong>{tr.to}</strong>
                            <div className="caption-5 text-[#52525B] mt-0.5">{tr.note}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedGrievance.events && selectedGrievance.events.length > 0 && (
                      <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="title-4 text-[#18181B]">
                            Individual Updates & Notifications
                          </span>
                          <span className="font-mono caption-4 text-[#52525B]">
                            {selectedGrievance.events.length} logged
                          </span>
                        </div>
                        <ul className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {[...selectedGrievance.events].reverse().map((ev) => (
                            <li
                              key={ev.id}
                              className="rounded-md border border-[#E4E4E7] bg-white px-3 py-2 text-xs space-y-0.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-mono text-[11px] font-bold text-[#1D4ED8]">
                                  {ev.eventType.replaceAll("_", " ")}
                                </span>
                                <time className="font-mono text-[10px] text-[#71717A]">
                                  {new Date(ev.createdAt).toLocaleString()}
                                </time>
                              </div>
                              <p className="text-[#18181B] leading-snug">{ev.message}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedGrievance.status === "Resolved" && (
                      <button
                        type="button"
                        disabled={reopeningId === selectedGrievance.id}
                        onClick={() => handleDisputeReopen(selectedGrievance.id)}
                        className="w-full min-h-11 px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-60 text-[#B91C1C] button-sm cursor-pointer transition-colors"
                      >
                        {reopeningId === selectedGrievance.id
                          ? "Reopening grievance…"
                          : "Not resolved properly? Dispute & Reopen to Rank 1"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        </main>
      </CitizenAuthGate>
    </div>
  );
}
