"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle,
  Clock,
  MagnifyingGlass,
  MapPin,
  Microphone,
  NotePencil,
  Robot,
  ShieldWarning,
  SpeakerHigh,
  Warning,
} from "@phosphor-icons/react";
import { useDebounce } from "@/hooks/use-debounce";

import Navbar from "@/components/Navbar";
import GovFooter from "@/components/GovFooter";
import CitizenAuthGate from "@/components/CitizenAuthGate";
import CitizenReplyDialog from "@/components/CitizenReplyDialog";
import { useLanguage } from "@/components/LanguageContext";
import { pickSpeechVoice, toBcp47Locale } from "@/lib/language-detect";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import RotatingText from "@/components/RotatingText";
import CountUp from "@/components/CountUp";
import AnimatedList, { type AnimatedListItem } from "@/components/AnimatedList";
import LinkedTasksPanel from "@/components/LinkedTasksPanel";
import UnifiedCaseTimeline, { getEscalationBadgeMeta } from "@/components/UnifiedCaseTimeline";
import SectionDropdown from "@/components/ui/SectionDropdown";
import ChangePasswordCard from "@/components/ChangePasswordCard";
import { extractApiError } from "@/lib/api";
import { useAuthSession } from "@/lib/auth-session";
import {
  correctGrievanceToV4Api,
  disputeGrievanceApi,
  fetchMyGrievances,
  replaceCachedGrievance,
  submitCitizenReplyApi,
  supplementMissingGrievanceFields,
} from "@/lib/grievance-api";
import {
  formatCaseAgePlain,
  formatCivicDate,
  formatPlainStatusLabel,
  getPolicyVersionBadgeClass,
  parseUtcTimestamp,
  useGrievancesStore,
  type GrievanceStatus,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

type StatusTab = "PENDING" | "ALL" | "ESCALATED" | "RESOLVED";

const isResolvedTicket = (status: string) =>
  status === "Resolved" || status === "RESOLVED" || status === "CLOSED";

const isPendingTicket = (g: SimulatedGrievance) => !isResolvedTicket(g.status);

const needsCitizenReply = (g: SimulatedGrievance) =>
  !isResolvedTicket(g.status) &&
  (g.citizenReplyStatus === "AWAITING_REPLY" ||
    g.citizenReplyStatus === "REMINDER_SENT" ||
    g.citizenReplyStatus === "NEEDS_HUMAN_ATTENTION" ||
    g.status === "CLARIFICATION_NEEDED");

function extractOfficerReplyPrompt(g: SimulatedGrievance): string {
  const reqEvents = (g.events || []).filter(
    (ev) => ev.eventType === "MARKED_AWAITING_CITIZEN_REPLY"
  );
  const latest = reqEvents[reqEvents.length - 1];
  const metaNote = latest?.metadata?.note;
  if (typeof metaNote === "string" && metaNote.trim()) {
    return metaNote.trim();
  }
  if (latest?.message) {
    const match = /\(([^()]{4,400})\)\./.exec(latest.message);
    if (match?.[1]) return match[1].trim();
    return latest.message;
  }
  if (g.status === "CLARIFICATION_NEEDED") {
    return "Please share additional details, ward/landmark, or confirm the exact civic issue so District staff can dispatch field crews.";
  }
  return "The assigned officer requested an update or confirmation before taking further action.";
}

function extractLatestCitizenReply(
  g: SimulatedGrievance
): { message: string; inputMode: string; createdAt: string } | null {
  const replyEvents = (g.events || []).filter(
    (ev) => ev.eventType === "CITIZEN_REPLY_RECEIVED"
  );
  const latest = replyEvents[replyEvents.length - 1];
  if (!latest) return null;
  const metaMsg = latest.metadata?.reply_message;
  const inputMode =
    typeof latest.metadata?.input_mode === "string"
      ? latest.metadata.input_mode
      : latest.message.toLowerCase().includes("via voice")
      ? "VOICE"
      : "TEXT";
  return {
    message: typeof metaMsg === "string" && metaMsg.trim() ? metaMsg.trim() : latest.message,
    inputMode,
    createdAt: latest.createdAt,
  };
}

const STATUS_TABS: { key: StatusTab; label: string }[] = [
  { key: "PENDING", label: "Pending & Active" },
  { key: "ALL", label: "All Grievances" },
  { key: "ESCALATED", label: "Escalated Cases" },
  { key: "RESOLVED", label: "Resolved" },
];

export default function CitizenDashboardWorkspace() {
  const { locale } = useLanguage();
  const session = useAuthSession();
  const sessionToken = session?.token;
  const sessionRole = session?.role;
  const grievances = useGrievancesStore();
  const [statusTab, setStatusTab] = useState<StatusTab>("PENDING");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeNotice, setDisputeNotice] = useState("");
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [citizenSimDate, setCitizenSimDate] = useState<string>("");
  const [citizenReplyBusy, setCitizenReplyBusy] = useState(false);
  const [citizenReplyNotice, setCitizenReplyNotice] = useState("");
  const [v4DescDraft, setV4DescDraft] = useState("");
  const [v4LandmarkDraft, setV4LandmarkDraft] = useState("");
  const [v4RefIdDraft, setV4RefIdDraft] = useState("");
  const [v4NoteDraft, setV4NoteDraft] = useState("");
  const [v4Busy, setV4Busy] = useState(false);
  const [v4Feedback, setV4Feedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [citizenReplyError, setCitizenReplyError] = useState("");
  const [replyDialogState, setReplyDialogState] = useState<{
    open: boolean;
    mode: "TEXT" | "VOICE";
  }>({ open: false, mode: "TEXT" });
  const [supplementDrafts, setSupplementDrafts] = useState<Record<string, string>>({});
  const [supplementSubmitting, setSupplementSubmitting] = useState(false);
  const [supplementFeedback, setSupplementFeedback] = useState<{
    ticketId: string;
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [timelineRefreshSignal, setTimelineRefreshSignal] = useState(0);
  const [clockNowMs, setClockNowMs] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const debouncedSearch = useDebounce(searchQuery, 300);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const pageSize = 20;

  useEffect(() => {
    const initTimer = window.setTimeout(() => setClockNowMs(Date.now()), 0);
    const intervalTimer = window.setInterval(() => setClockNowMs(Date.now()), 60_000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalTimer);
    };
  }, []);

  useEffect(() => {
    if (!sessionToken || sessionRole !== "user") {
      return;
    }
    let active = true;
    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (active && !controller.signal.aborted) {
        setLoadingList(true);
      }
    });
    const loadLatest = (showErrors: boolean) =>
      fetchMyGrievances(25, 0, { signal: controller.signal })
        .catch((requestError) => {
          if (
            !showErrors ||
            (requestError as { name?: string })?.name === "AbortError" ||
            (requestError as { code?: string })?.code === "ERR_CANCELED"
          ) {
            return;
          }
          setDashboardError(
            extractApiError(requestError, "Could not load your grievances from the server.")
          );
        })
        .finally(() => {
          if (active && !controller.signal.aborted) {
            setLoadingList(false);
          }
        });

    void loadLatest(true);

    // Poll every 15s and refresh on tab focus so officer reply requests appear live without reload
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadLatest(false);
      }
    }, 15_000);
    const handleFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void loadLatest(false);
      }
    };
    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
      controller.abort();
    };
  }, [sessionToken, sessionRole]);

  const counts = useMemo(
    () => ({
      pending: grievances.filter(isPendingTicket).length,
      escalated: grievances.filter(
        (g) =>
          g.status === "Escalated to Rank #1" ||
          g.status === "Transferred" ||
          g.status === "HUMAN_REVIEW" ||
          g.status === "HUMAN_VERIFICATION_REQUIRED" ||
          g.status === "REOPENED_ESCALATED" ||
          g.status === "HUMAN_INTERVENTION_REQUIRED" ||
          g.status === "NEEDS_SENIOR_INTERVENTION"
      ).length,
      automated: grievances.filter(
        (g) =>
          g.status === "AI Auto-Dispatched" ||
          g.status === "In Progress" ||
          g.status === "ASSIGNED" ||
          g.status === "IN_PROGRESS"
      ).length,
      resolved: grievances.filter(
        (g) => g.status === "Resolved" || g.status === "RESOLVED" || g.status === "CLOSED"
      ).length,
    }),
    [grievances]
  );

  const filteredGrievances = useMemo(() => {
    const statusFiltered =
      statusTab === "PENDING"
        ? grievances.filter(isPendingTicket)
        : statusTab === "ESCALATED"
        ? grievances.filter(
            (g) =>
              g.status === "Escalated to Rank #1" ||
              g.status === "Transferred" ||
              g.status === "HUMAN_REVIEW" ||
              g.status === "HUMAN_VERIFICATION_REQUIRED" ||
              g.status === "REOPENED_ESCALATED" ||
              g.status === "HUMAN_INTERVENTION_REQUIRED" ||
              g.status === "NEEDS_SENIOR_INTERVENTION"
          )
        : statusTab === "RESOLVED"
        ? grievances.filter(
            (g) => g.status === "Resolved" || g.status === "RESOLVED" || g.status === "CLOSED"
          )
        : grievances;

    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return statusFiltered;
    return statusFiltered.filter(
      (g) =>
        g.id.toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        (g.ward || "").toLowerCase().includes(q)
    );
  }, [grievances, statusTab, debouncedSearch]);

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
        meta: formatPlainStatusLabel(g.status),
      })),
    [pagedGrievances]
  );

  const getBadgeStyle = (g: SimulatedGrievance) => {
    if (g.status === "Resolved" || g.status === "RESOLVED" || g.status === "CLOSED") {
      return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
    }
    if (
      g.status === "NEEDS_SENIOR_INTERVENTION" ||
      g.status === "HUMAN_INTERVENTION_REQUIRED" ||
      g.humanInterventionRequired
    ) {
      return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
    }
    if (g.status === "REOPENED_ESCALATED") {
      return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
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
    const trimmedReason = disputeReason.trim();
    if (trimmedReason.length < 3) {
      setDashboardError("Please enter a short dispute reason (at least 3 characters) explaining why resolution is incomplete.");
      return;
    }
    setDashboardError("");
    setDisputeNotice("");
    setReopeningId(grievanceId);
    try {
      const simulatedIso = citizenSimDate
        ? new Date(`${citizenSimDate}T12:00:00Z`).toISOString()
        : undefined;
      const result = await disputeGrievanceApi(grievance.numericId, {
        reason: trimmedReason,
        simulatedNow: simulatedIso,
      });
      replaceCachedGrievance({
        ...grievance,
        status: result.status as SimulatedGrievance["status"],
        escalationLevel: result.escalationLevel,
        ownerRole: result.ownerRole,
        currentOwnerName: result.currentOwnerName,
        currentOwnerEmail: result.currentOwnerEmail,
        originalCreatedAt: result.originalCreatedAt,
        currentSlaDeadline: result.currentSlaDeadline,
        slaDueAt: result.currentSlaDeadline,
        humanInterventionRequired: result.humanInterventionRequired,
        reopenCount: result.reopenCount,
        resolvedAt: undefined,
      });
      await fetchMyGrievances().catch(() => null);
      setDisputeReason("");
      setDisputeNotice(
        `Reopened under ${grievance.id} — direct access transferred to District Authority, escalated to Level ${result.escalationLevel} (${result.ownerRole})${
          citizenSimDate ? ` using simulated date ${citizenSimDate}` : ""
        }. Earlier evidence and history are preserved.`
      );
      setStatusTab("ALL");
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setDashboardError(extractApiError(requestError, "Could not reopen this complaint. Please try again."));
    } finally {
      setReopeningId(null);
    }
  };

  const handleCitizenReplySubmit = async (
    grievance: SimulatedGrievance,
    payload: { message: string; inputMode: "TEXT" | "VOICE"; language: "en" | "hi" | "mr" }
  ) => {
    if (citizenReplyBusy) return;
    setDashboardError("");
    setCitizenReplyError("");
    setCitizenReplyNotice("");
    setCitizenReplyBusy(true);
    try {
      const res = await submitCitizenReplyApi(grievance.numericId, payload.message, {
        inputMode: payload.inputMode,
        language: payload.language,
      });
      replaceCachedGrievance({
        ...grievance,
        status: res.reopened ? (res.status as GrievanceStatus) : grievance.status,
        resolvedAt: res.reopened ? undefined : grievance.resolvedAt,
        citizenReplyStatus: res.citizenReplyStatus,
      });
      setReplyDialogState({ open: false, mode: "TEXT" });
      setCitizenReplyNotice(res.message);
      await fetchMyGrievances().catch(() => null);
      setTimelineRefreshSignal((n) => n + 1);
    } catch (requestError) {
      setCitizenReplyError(
        extractApiError(requestError, "Could not send your reply right now.")
      );
    } finally {
      setCitizenReplyBusy(false);
    }
  };

  const handleReadOfficerQuestion = (question: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const bcp47 = toBcp47Locale(locale);
    const utterance = new SpeechSynthesisUtterance(question);
    utterance.lang = bcp47;
    const matched = pickSpeechVoice(window.speechSynthesis.getVoices(), bcp47);
    if (matched) utterance.voice = matched;
    window.speechSynthesis.speak(utterance);
  };

  return (
    <div className="relative min-h-screen bg-[#F7F5F0] text-[#1F2937] overflow-x-clip flex flex-col">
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
        <section className="relative border-b border-[#E2DED5] bg-[#FCFBFA] overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-45">
            <DotGrid
              dotSize={3}
              gap={26}
              baseColor="#D1CCC0"
              activeColor="#0B2545"
              opacity={0.65}
              fade={0.5}
              mouseInteraction
              clickShock={false}
            />
          </div>

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-8 sm:pt-10 pb-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center gap-3 font-mono caption-3 uppercase text-[#133B6B]">
                <span className="inline-block h-px w-6 bg-[#0B2545]" />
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
                className="heading-2 text-[#0B2545]"
              />

              <div className="flex flex-wrap items-center gap-2 title-3 text-[#1F2937]">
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
                  highlightColor="#EBF2FA"
                  mainClassName="title-4 text-[#0B2545] rounded-md border border-[#E2DED5]"
                />
              </div>
            </div>

            <Link
              href="/user/complaint"
              className="self-start lg:self-end inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] text-white button-md transition-colors"
            >
              <NotePencil size={17} weight="regular" />
              <span>File New Complaint</span>
              <ArrowRight size={16} weight="regular" />
            </Link>
          </div>
        </section>

        <main id="main-content" className="max-w-7xl w-full mx-auto flex-1 px-4 sm:px-8 py-10 space-y-8">
          {/* 4-Column Status KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E2DED5] bg-[#E2DED5] gap-px rounded-xl overflow-hidden shadow-xs">
            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#B45309]">
                Pending Action
              </span>
              <div className="font-mono heading-3 text-[#B45309] mt-1 tabular-nums">
                <CountUp to={counts.pending} duration={0.8} />
              </div>
              <p className="body-6 text-[#4B5563] mt-1">Open &amp; active grievances</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#B91C1C]">
                Rank 1 / Transferred
              </span>
              <div className="font-mono heading-3 text-[#B91C1C] mt-1 tabular-nums">
                <CountUp to={counts.escalated} duration={0.8} />
              </div>
              <p className="body-6 text-[#4B5563] mt-1">Under senior review</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#133B6B]">
                Work Orders Active
              </span>
              <div className="font-mono heading-3 text-[#133B6B] mt-1 tabular-nums">
                <CountUp to={counts.automated} duration={0.8} />
              </div>
              <p className="body-6 text-[#4B5563] mt-1">Field crews assigned</p>
            </div>

            <div className="bg-white p-5">
              <span className="font-mono caption-3 uppercase text-[#138808]">
                Resolved
              </span>
              <div className="font-mono heading-3 text-[#138808] mt-1 tabular-nums">
                <CountUp to={counts.resolved} duration={0.8} />
              </div>
              <p className="body-6 text-[#4B5563] mt-1">Completed &amp; verified</p>
            </div>
          </div>

          <section className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="heading-4 text-[#0B2545]">Your Grievance Status Queue</h2>
                <p className="body-6 text-[#4B5563] mt-0.5">
                  Select any complaint card on the left to inspect its live SLA status and AI triage plan
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative w-full sm:w-60">
                  <MagnifyingGlass
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#4B5563]"
                  />
                  <input
                    type="search"
                    aria-label="Search your grievances"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Search ID, category, ward…"
                    className="w-full h-10 pl-9 pr-3 rounded-lg border border-[#D1CCC0] bg-white text-xs text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#D1CCC0] bg-white p-1">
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
                          ? "bg-[#0B2545] text-white"
                          : "text-[#4B5563] hover:bg-[#EFECE6] hover:text-[#0B2545]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                {loadingList && grievances.length === 0 ? (
                  <div className="space-y-3" aria-label="Loading grievances">
                    {[0, 1, 2].map((idx) => (
                      <div key={idx} className="h-28 animate-pulse rounded-xl border border-[#E2DED5] bg-white" />
                    ))}
                  </div>
                ) : listItems.length > 0 ? (
                  <AnimatedList
                    items={listItems}
                    theme="light"
                    frame={false}
                    width="100%"
                    maxHeight={500}
                    gap={10}
                    radius={10}
                    accentColor="#133B6B"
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
                              ? "border-[#133B6B] ring-1 ring-[#133B6B]"
                              : "border-[#E2DED5] hover:border-[#D1CCC0]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-2 caption-3">
                              <span className="font-mono text-[#0B2545]">{g.id}</span>
                              <span
                                className={`font-mono text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${getPolicyVersionBadgeClass(
                                  g.policyVersionLabel
                                )}`}
                              >
                                {g.policyVersionLabel || `V${g.policyVersionApplied ?? 1}`}
                              </span>
                              <span className="text-[#D1CCC0]">/</span>
                              <span className="text-[#133B6B]">{g.category}</span>
                            </div>
                            <span
                              className={`caption-3 px-2.5 py-0.5 rounded-md border font-semibold ${getBadgeStyle(
                                g
                              )}`}
                            >
                              {formatPlainStatusLabel(g.status)}
                            </span>
                          </div>

                          <p className="title-2 text-[#0B2545] line-clamp-1">{g.title}</p>

                          {needsCitizenReply(g) && (
                            <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B] bg-[#FFFBEB] px-2.5 py-1 text-[11px] font-bold text-[#92400E]">
                              <Microphone size={13} weight="bold" />
                              <span>Reply Requested · Text or Voice</span>
                            </div>
                          )}

                          {(g.isGrouped || (g.linkedReportsCount ?? g.incidentMemberCount ?? 1) > 1) &&
                            g.rootIncidentId && (
                              <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[#BFDBFE] bg-[#EBF2FA] px-2.5 py-1 text-[11px] font-medium text-[#133B6B]">
                                <span className="font-mono font-bold">{g.rootIncidentId}</span>
                                <span>
                                  ({g.linkedReportsCount ?? g.incidentMemberCount ?? 2} reports in area)
                                </span>
                              </div>
                            )}

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 body-6 text-[#4B5563]">
                            <span className="inline-flex items-center gap-1.5">
                              <MapPin size={14} weight="regular" className="text-[#133B6B]" />
                              {g.ward}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono caption-4 text-[#0B2545]">
                              <Clock size={13} weight="regular" className="text-[#138808]" />
                              {g.slaEta}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                ) : (
                  <div className="rounded-xl border border-[#E2DED5] bg-white p-8 text-center space-y-3">
                    <p className="body-3 text-[#4B5563]">
                      {searchQuery.trim()
                        ? "No grievances match your search filter."
                        : "No grievances match this status filter."}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {searchQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setPage(0);
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#D1CCC0] bg-[#F7F5F0] text-[#0B2545] button-sm cursor-pointer"
                        >
                          Clear Search
                        </button>
                      )}
                      <Link
                        href="/user/complaint"
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0B2545] text-white button-sm"
                      >
                        <NotePencil size={15} weight="regular" />
                        <span>File a New Complaint</span>
                      </Link>
                    </div>
                  </div>
                )}
                {filteredGrievances.length > pageSize && (
                  <div className="mt-3 flex items-center justify-between rounded-lg border border-[#E2DED5] bg-white px-4 py-2.5 text-xs font-mono text-[#4B5563]">
                    <span>
                      Page {safePage + 1} of {pageCount} ({filteredGrievances.length} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        className="px-2.5 py-1 rounded border border-[#D1CCC0] bg-white text-[#0B2545] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= pageCount - 1}
                        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                        className="px-2.5 py-1 rounded border border-[#D1CCC0] bg-white text-[#0B2545] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5">
                {selectedGrievance && (
                  <div className="rounded-xl bg-white border border-[#E2DED5] p-6 space-y-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-3.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono caption-3 text-[#133B6B]">
                            {selectedGrievance.id} · {selectedGrievance.tierLabel}
                          </span>
                          <span
                            title={selectedGrievance.policyVersionReason}
                            className={`font-mono text-[11px] font-extrabold px-2 py-0.5 rounded border ${getPolicyVersionBadgeClass(
                              selectedGrievance.policyVersionLabel
                            )}`}
                          >
                            Policy {selectedGrievance.policyVersionLabel || `V${selectedGrievance.policyVersionApplied ?? 1}`}
                          </span>
                        </div>
                        <h3 className="heading-5 text-[#0B2545] mt-0.5">
                          {selectedGrievance.category}
                        </h3>
                      </div>
                      <span
                        className={`caption-3 px-2.5 py-1 rounded-md border font-semibold ${getBadgeStyle(
                          selectedGrievance
                        )}`}
                      >
                        {formatPlainStatusLabel(selectedGrievance.status)}
                      </span>
                    </div>

                    <p className="body-3 text-[#4B5563]">{selectedGrievance.description}</p>

                    {needsCitizenReply(selectedGrievance) && (
                      <div className="rounded-lg border-2 border-[#D97706] bg-[#FFFBEB] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#92400E]">
                            <Warning size={15} weight="bold" />
                            Action Required · Reply to Higher Authority
                          </span>
                          <span className="rounded border border-[#FCD34D] bg-white px-2 py-0.5 text-[11px] font-bold text-[#92400E]">
                            Stay Open Until Confirmed
                          </span>
                        </div>
                        <div className="rounded-md border border-[#FDE68A] bg-white p-3 space-y-1">
                          <span className="font-mono text-[10px] font-bold uppercase text-[#92400E] block">
                            {selectedGrievance.assignedAuthorityName || "Higher Authority"} asked:
                          </span>
                          <p className="text-sm font-medium text-[#0B2545] leading-relaxed">
                            {extractOfficerReplyPrompt(selectedGrievance)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCitizenReplyError("");
                              setReplyDialogState({ open: true, mode: "VOICE" });
                            }}
                            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-[#133B6B] hover:bg-[#0B2545] text-white text-xs font-bold cursor-pointer"
                          >
                            <Microphone size={15} weight="bold" />
                            <span>Reply by Voice</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCitizenReplyError("");
                              setReplyDialogState({ open: true, mode: "TEXT" });
                            }}
                            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-[#0B2545] bg-white hover:bg-[#F7F5F0] text-[#0B2545] text-xs font-bold cursor-pointer"
                          >
                            <NotePencil size={15} weight="bold" />
                            <span>Write Reply</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleReadOfficerQuestion(
                                extractOfficerReplyPrompt(selectedGrievance)
                              )
                            }
                            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-md border border-[#FCD34D] bg-white hover:bg-[#FEF3C7] text-[#92400E] text-xs font-bold cursor-pointer"
                          >
                            <SpeakerHigh size={15} weight="bold" />
                            <span>Listen</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {!needsCitizenReply(selectedGrievance) &&
                      selectedGrievance.citizenReplyStatus === "REPLIED" &&
                      (() => {
                        const lastReply = extractLatestCitizenReply(selectedGrievance);
                        return (
                          <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-[#065F46]">
                                Your Reply Was Sent to the Officer
                              </span>
                              {lastReply && (
                                <span className="rounded border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#138808]">
                                  {lastReply.inputMode === "VOICE" ? "VOICE REPLY" : "TEXT REPLY"}
                                </span>
                              )}
                            </div>
                            {lastReply && (
                              <p className="text-[#065F46] leading-snug">{lastReply.message}</p>
                            )}
                          </div>
                        );
                      })()}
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

                    <div className="rounded-lg bg-[#F7F5F0] border border-[#E2DED5] p-4 space-y-2.5 body-6">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">Assigned Desk</span>
                        <span className="font-semibold text-[#0B2545] text-right">
                          {selectedGrievance.assignedRank > 0
                            ? `Rank #${selectedGrievance.assignedRank} · `
                            : ""}
                          {selectedGrievance.assignedAuthorityName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">Assigned to</span>
                        <span
                          className={`caption-3 px-2 py-0.5 rounded border font-semibold ${
                            getEscalationBadgeMeta({
                              escalationLevel: selectedGrievance.escalationLevel,
                              ownerRole: selectedGrievance.ownerRole,
                              humanInterventionRequired:
                                selectedGrievance.humanInterventionRequired,
                              status: selectedGrievance.status,
                            }).className
                          }`}
                        >
                          Assigned to:{" "}
                          {
                            getEscalationBadgeMeta({
                              escalationLevel: selectedGrievance.escalationLevel,
                              ownerRole: selectedGrievance.ownerRole,
                              humanInterventionRequired:
                                selectedGrievance.humanInterventionRequired,
                              status: selectedGrievance.status,
                            }).label
                          }
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">Location Pin</span>
                        <span className="font-mono caption-3 text-[#133B6B]">
                          {selectedGrievance.latitude.toFixed(4)}° N,{" "}
                          {selectedGrievance.longitude.toFixed(4)}° E
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">Target Deadline</span>
                        <span className="font-semibold text-[#138808] text-right">
                          {selectedGrievance.currentSlaDeadline
                            ? formatCivicDate(selectedGrievance.currentSlaDeadline)
                            : selectedGrievance.slaEta}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#4B5563]">Original Filing Date</span>
                        <span className="caption-4 font-semibold text-[#0B2545] text-right">
                          {formatCivicDate(selectedGrievance.originalCreatedAt || selectedGrievance.createdAt)}
                          {clockNowMs > 0
                            ? (() => {
                                const origDate = parseUtcTimestamp(
                                  selectedGrievance.originalCreatedAt || selectedGrievance.createdAt
                                );
                                const origTs = origDate ? origDate.getTime() : NaN;
                                const hrs = Number.isFinite(origTs)
                                  ? Math.max(0, (clockNowMs - origTs) / 3600_000)
                                  : 0;
                                return ` (${formatCaseAgePlain(hrs)} old)`;
                              })()
                            : ""}
                        </span>
                      </div>
                      {(selectedGrievance.reopenCount ?? 0) > 0 && (
                        <div className="rounded-md border border-[#BFDBFE] bg-[#EBF2FA] px-3 py-2 text-xs font-semibold text-[#0B2545]">
                          Reopened under the same reference number — your earlier evidence and history are preserved.
                        </div>
                      )}
                      {selectedGrievance.beforePhotoUrl && (
                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E2DED5]">
                          <span className="text-[#4B5563]">Before-Repair Baseline</span>
                          <span className="font-mono caption-4 font-semibold text-[#138808] text-right">
                            {selectedGrievance.beforePhotoFilename || "Stored on ticket"}
                            {selectedGrievance.beforePhotoSha256
                              ? ` · SHA-256 ${selectedGrievance.beforePhotoSha256.slice(0, 10)}…`
                              : ""}
                          </span>
                        </div>
                      )}
                      {selectedGrievance.slaDeadline && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#4B5563]">SLA Deadline</span>
                          <span className="font-mono caption-3 text-[#0B2545]">
                            {formatCivicDate(selectedGrievance.slaDeadline)}
                          </span>
                        </div>
                      )}
                      {selectedGrievance.customFieldsJson &&
                        Object.keys(selectedGrievance.customFieldsJson).length > 0 && (
                          <div className="pt-2 border-t border-[#E2DED5] space-y-1">
                            <span className="font-mono caption-4 uppercase text-[#4B5563] block">
                              Submitted Schema Details
                            </span>
                            {Object.entries(selectedGrievance.customFieldsJson).map(([k, v]) => (
                              <div key={k} className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-mono text-[#4B5563]">{k}</span>
                                <span className="font-semibold text-[#0B2545] text-right">
                                  {String(v ?? "")}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                    </div>

                    {selectedGrievance.missingFieldsJson &&
                      selectedGrievance.missingFieldsJson.length > 0 && (
                        <div className="rounded-lg border-2 border-[#D97706] bg-[#FFFBEB] p-4 space-y-3">
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#B45309]">
                              <Warning size={14} weight="bold" />
                              Policy Updated (V{selectedGrievance.policyVersionApplied ?? 2})
                            </span>
                            <p className="text-xs sm:text-sm font-semibold text-[#18181B]">
                              Please provide the missing detail(s) to continue — your case ID ({selectedGrievance.id}) and history remain unchanged.
                            </p>
                          </div>

                          <div className="space-y-2.5">
                            {selectedGrievance.missingFieldsJson.map((field) => {
                              const draftKey = `${selectedGrievance.id}:${field.name}`;
                              const enumChoices =
                                field.type === "enum" && field.constraint
                                  ? field.constraint.split("|").map((c) => c.trim()).filter(Boolean)
                                  : [];
                              return (
                                <div key={field.name} className="space-y-1">
                                  <label
                                    htmlFor={`supp-${selectedGrievance.id}-${field.name}`}
                                    className="block text-xs font-semibold text-[#18181B]"
                                  >
                                    {field.label}
                                    {field.required && <span className="text-[#B91C1C] ml-0.5">*</span>}
                                    {field.constraint && (
                                      <span className="ml-1.5 font-mono text-[10px] font-normal text-[#52525B]">
                                        ({field.constraint})
                                      </span>
                                    )}
                                  </label>
                                  {field.validationError && (
                                    <p className="text-[11px] font-medium text-[#B91C1C]">
                                      Previous answer needs update: {field.validationError}
                                    </p>
                                  )}
                                  {field.type === "boolean" ? (
                                    <select
                                      id={`supp-${selectedGrievance.id}-${field.name}`}
                                      value={supplementDrafts[draftKey] ?? ""}
                                      onChange={(e) =>
                                        setSupplementDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: e.target.value,
                                        }))
                                      }
                                      className="h-9 w-full rounded-md border border-[#D4D4D8] bg-white px-3 text-xs sm:text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                                    >
                                      <option value="">Select Yes / No...</option>
                                      <option value="true">Yes</option>
                                      <option value="false">No</option>
                                    </select>
                                  ) : field.type === "enum" && enumChoices.length > 0 ? (
                                    <select
                                      id={`supp-${selectedGrievance.id}-${field.name}`}
                                      value={supplementDrafts[draftKey] ?? ""}
                                      onChange={(e) =>
                                        setSupplementDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: e.target.value,
                                        }))
                                      }
                                      className="h-9 w-full rounded-md border border-[#D4D4D8] bg-white px-3 text-xs sm:text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                                    >
                                      <option value="">Select choice...</option>
                                      {enumChoices.map((choice) => (
                                        <option key={choice} value={choice}>
                                          {choice}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      id={`supp-${selectedGrievance.id}-${field.name}`}
                                      type={field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                                      value={supplementDrafts[draftKey] ?? ""}
                                      onChange={(e) =>
                                        setSupplementDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: e.target.value,
                                        }))
                                      }
                                      placeholder={
                                        field.placeholder || `Enter ${field.label.toLowerCase()}...`
                                      }
                                      className="h-9 w-full rounded-md border border-[#D4D4D8] bg-white px-3 text-xs sm:text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {supplementFeedback?.ticketId === selectedGrievance.id &&
                            supplementFeedback.kind === "err" && (
                              <p role="alert" className="text-xs font-semibold text-[#B91C1C]">
                                {supplementFeedback.text}
                              </p>
                            )}

                          <button
                            type="button"
                            disabled={supplementSubmitting}
                            onClick={async () => {
                              const fieldsToSend: Record<string, unknown> = {};
                              for (const field of selectedGrievance.missingFieldsJson || []) {
                                const draftKey = `${selectedGrievance.id}:${field.name}`;
                                const val = (supplementDrafts[draftKey] || "").trim();
                                if (field.required && !val) {
                                  setSupplementFeedback({
                                    ticketId: selectedGrievance.id,
                                    kind: "err",
                                    text: `Please fill ${field.label}.`,
                                  });
                                  return;
                                }
                                if (val) {
                                  if (field.type === "integer") {
                                    const num = Number(val);
                                    if (!Number.isInteger(num)) {
                                      setSupplementFeedback({
                                        ticketId: selectedGrievance.id,
                                        kind: "err",
                                        text: `${field.label} requires a whole integer.`,
                                      });
                                      return;
                                    }
                                    fieldsToSend[field.name] = num;
                                  } else if (field.type === "boolean") {
                                    fieldsToSend[field.name] = val === "true";
                                  } else {
                                    fieldsToSend[field.name] = val;
                                  }
                                }
                              }
                              setSupplementSubmitting(true);
                              setSupplementFeedback(null);
                              try {
                                const updated = await supplementMissingGrievanceFields(
                                  selectedGrievance.id,
                                  fieldsToSend
                                );
                                setSupplementFeedback({
                                  ticketId: updated.id,
                                  kind: "ok",
                                  text: "Missing policy details saved cleanly without changing your ticket ID.",
                                });
                              } catch (cause) {
                                setSupplementFeedback({
                                  ticketId: selectedGrievance.id,
                                  kind: "err",
                                  text: extractApiError(cause, "Could not save missing details."),
                                });
                              } finally {
                                setSupplementSubmitting(false);
                              }
                            }}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                          >
                            {supplementSubmitting ? "Saving…" : "Submit Missing Details"}
                          </button>
                        </div>
                      )}

                    {supplementFeedback?.ticketId === selectedGrievance.id &&
                      supplementFeedback.kind === "ok" &&
                      (!selectedGrievance.missingFieldsJson ||
                        selectedGrievance.missingFieldsJson.length === 0) && (
                        <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#138808]">
                          {supplementFeedback.text}
                        </div>
                      )}

                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EBF2FA] p-4 space-y-1.5">
                      <div className="flex items-center gap-2 title-4 text-[#0B2545]">
                        {selectedGrievance.tier === "TYPE_1_SENSITIVE" ? (
                          <ShieldWarning size={16} weight="regular" className="text-[#B91C1C]" />
                        ) : selectedGrievance.tier === "TYPE_2_AUTOMATED" ? (
                          <Robot size={16} weight="regular" className="text-[#138808]" />
                        ) : (
                          <Warning size={16} weight="regular" className="text-[#B45309]" />
                        )}
                        <span>AI Decision &amp; Field Action Plan</span>
                      </div>
                      <p className="body-6 text-[#1F2937] whitespace-pre-line">
                        {selectedGrievance.actionPlan}
                      </p>
                    </div>

                    {selectedGrievance.transferHistory.length > 0 && (
                      <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-2">
                        <div className="flex items-center gap-1.5 title-4 text-[#138808]">
                          <CheckCircle size={15} weight="regular" />
                          <span>Authority Transfer Log</span>
                        </div>
                        {selectedGrievance.transferHistory.map((tr, i) => (
                          <div key={i} className="body-6 text-[#1F2937]">
                            Moved from <strong>{tr.from}</strong> → <strong>{tr.to}</strong>
                            <div className="caption-5 text-[#4B5563] mt-0.5">{tr.note}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedGrievance.events && selectedGrievance.events.length > 0 && (
                      <div className="rounded-lg border border-[#E2DED5] bg-[#F7F5F0] p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="title-4 text-[#0B2545]">
                            Individual Updates &amp; Notifications
                          </span>
                          <span className="font-mono caption-4 text-[#4B5563]">
                            {selectedGrievance.events.length} logged
                          </span>
                        </div>
                        <ul className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {[...selectedGrievance.events].reverse().map((ev) => (
                            <li
                              key={ev.id}
                              className="rounded-md border border-[#E2DED5] bg-white px-3 py-2 text-xs space-y-0.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-mono text-[11px] font-bold text-[#133B6B]">
                                  {ev.eventType.replaceAll("_", " ")}
                                </span>
                                <time className="font-mono text-[10px] text-[#6B7280]">
                                  {new Date(ev.createdAt).toLocaleString()}
                                </time>
                              </div>
                              <p className="text-[#1F2937] leading-snug">{ev.message}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedGrievance.securityActionBlocked && (
                      <div
                        role="alert"
                        className="rounded-lg border border-[#B91C1C] bg-[#FEF2F2] p-3.5 text-xs space-y-1"
                      >
                        <div className="font-mono font-bold text-[#B91C1C]">
                          Security Guard: Unauthorized Request Blocked · Permissions Unchanged
                        </div>
                        <p className="text-[#7F1D1D] leading-snug">
                          {selectedGrievance.securityReason ||
                            "Instructions asking to override rules, close the ticket, or elevate privileges were blocked. Your genuine civic issue continues normally."}
                        </p>
                      </div>
                    )}

                    {selectedGrievance.dismantled && (
                      <div className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-3.5 text-xs space-y-1">
                        <div className="font-mono font-bold text-[#92400E]">
                          Dismantled · Non-Actionable Submission (No Work Order Issued)
                        </div>
                        <p className="text-[#78350F] leading-snug">
                          {selectedGrievance.dismantledReason ||
                            "This entry did not contain a valid civic issue and was dismantled from dispatch."}
                        </p>
                      </div>
                    )}

                    {(selectedGrievance.policyVersionLabel === "V3" ||
                      selectedGrievance.status === "CLARIFICATION_NEEDED" ||
                      selectedGrievance.dismantled ||
                      selectedGrievance.overdueFlagged) &&
                      !isResolvedTicket(selectedGrievance.status) && (
                        <div className="rounded-lg border-2 border-[#133B6B]/40 bg-[#EFF6FF] p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#0B2545]">
                              Correct &amp; Transfer to V4 ({selectedGrievance.id})
                            </span>
                            <span className="rounded border border-[#BFDBFE] bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#133B6B]">
                              Same ID · History Preserved
                            </span>
                          </div>
                          <p className="text-xs text-[#1E3A8A] leading-snug">
                            Fix your V3 complaint after rejection, missing ID, or SLA delay and promote it straight to <strong>V4</strong> for priority review.
                          </p>
                          <textarea
                            rows={2}
                            value={v4DescDraft}
                            onChange={(e) => setV4DescDraft(e.target.value)}
                            placeholder="Enter corrected civic complaint description..."
                            className="w-full rounded-md border border-[#BFDBFE] bg-white px-3 py-2 text-xs text-[#0B2545] placeholder:text-[#6B7280] focus:border-[#133B6B] focus:outline-none"
                          />
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={v4LandmarkDraft}
                              onChange={(e) => setV4LandmarkDraft(e.target.value)}
                              placeholder="Landmark (e.g., Near Gandhi Chowk)"
                              className="h-9 rounded-md border border-[#BFDBFE] bg-white px-3 text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={v4RefIdDraft}
                              onChange={(e) => setV4RefIdDraft(e.target.value)}
                              placeholder="Category / Ref ID (e.g., C001)"
                              className="h-9 rounded-md border border-[#BFDBFE] bg-white px-3 text-xs font-mono text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
                            />
                          </div>
                          <input
                            type="text"
                            value={v4NoteDraft}
                            onChange={(e) => setV4NoteDraft(e.target.value)}
                            placeholder="Correction note (optional)"
                            className="h-9 w-full rounded-md border border-[#BFDBFE] bg-white px-3 text-xs text-[#0B2545] focus:border-[#133B6B] focus:outline-none"
                          />
                          {v4Feedback && (
                            <div
                              className={`rounded px-3 py-2 text-xs font-semibold ${
                                v4Feedback.kind === "ok"
                                  ? "border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                                  : "border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                              }`}
                            >
                              {v4Feedback.text}
                            </div>
                          )}
                          <button
                            type="button"
                            disabled={v4Busy}
                            onClick={async () => {
                              const correctedDesc = v4DescDraft.trim();
                              if (correctedDesc.length < 5) {
                                setV4Feedback({
                                  kind: "err",
                                  text: "Enter at least 5 characters describing the real civic issue.",
                                });
                                return;
                              }
                              setV4Busy(true);
                              setV4Feedback(null);
                              try {
                                const updated = await correctGrievanceToV4Api(
                                  selectedGrievance.numericId,
                                  {
                                    description: correctedDesc,
                                    landmark: v4LandmarkDraft.trim() || undefined,
                                    category_id: /^C\d{3}$/i.test(v4RefIdDraft.trim())
                                      ? v4RefIdDraft.trim().toUpperCase()
                                      : undefined,
                                    reference_id: v4RefIdDraft.trim() || undefined,
                                    correction_note: v4NoteDraft.trim() || undefined,
                                  }
                                );
                                setV4DescDraft("");
                                setV4LandmarkDraft("");
                                setV4RefIdDraft("");
                                setV4NoteDraft("");
                                setV4Feedback({
                                  kind: "ok",
                                  text: `${updated.id} corrected and promoted to Policy ${updated.policyVersionLabel || "V4"}!`,
                                });
                                await fetchMyGrievances().catch(() => null);
                                setTimelineRefreshSignal((n) => n + 1);
                              } catch (err) {
                                setV4Feedback({
                                  kind: "err",
                                  text: extractApiError(err, "Could not promote to V4 right now."),
                                });
                              } finally {
                                setV4Busy(false);
                              }
                            }}
                            className="h-9 px-4 rounded-md bg-[#0B2545] hover:bg-[#133B6B] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                          >
                            {v4Busy ? "Transferring to V4…" : "Correct & Transfer to V4"}
                          </button>
                        </div>
                      )}

                    <SectionDropdown
                      defaultOpen={false}
                      icon={<Clock size={16} className="text-[#1D4ED8]" />}
                      title="Linked Department Tasks & Progress"
                      subtitle="Check which departments are working or waiting on dependencies."
                      contentClassName="p-3"
                    >
                      <LinkedTasksPanel
                        key={selectedGrievance.numericId}
                        grievanceId={selectedGrievance.numericId}
                        mode="citizen"
                      />
                    </SectionDropdown>

                    <SectionDropdown
                      key={`timeline-dd-${selectedGrievance.numericId}-${selectedGrievance.reopenCount ?? 0}-${selectedGrievance.escalationLevel ?? 1}`}
                      defaultOpen={Boolean(
                        (selectedGrievance.reopenCount ?? 0) > 0 ||
                          (selectedGrievance.escalationLevel ?? 1) > 1 ||
                          selectedGrievance.humanInterventionRequired
                      )}
                      icon={<Clock size={16} className="text-[#0B2545]" />}
                      title="Full Case History & Escalation Timeline"
                      subtitle="Complete audit trail, status updates, and deadline changes under one ID."
                      contentClassName="p-3"
                    >
                      <UnifiedCaseTimeline
                        key={`timeline-${selectedGrievance.numericId}`}
                        grievanceId={selectedGrievance.numericId}
                        simulatedNowIso={
                          citizenSimDate
                            ? new Date(`${citizenSimDate}T12:00:00Z`).toISOString()
                            : undefined
                        }
                        refreshSignal={timelineRefreshSignal}
                      />
                    </SectionDropdown>

                    {citizenReplyNotice && (
                      <div
                        role="status"
                        className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#138808]"
                      >
                        {citizenReplyNotice}
                      </div>
                    )}

                    {disputeNotice && (
                      <div
                        role="status"
                        className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-semibold text-[#B45309]"
                      >
                        {disputeNotice}
                      </div>
                    )}

                    {isResolvedTicket(selectedGrievance.status) && (
                      <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 space-y-3">
                        <div className="space-y-1.5">
                          <div className="title-4 text-[#B91C1C]">
                            Still Having This Issue? Reopen &amp; Escalate Under {selectedGrievance.id}
                          </div>
                          {/* Escalation Ladder Preview: Local Body -> Tahsil -> District */}
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                (selectedGrievance.escalationLevel ?? 1) <= 1
                                  ? "border-[#0B2545] bg-[#0B2545] text-white"
                                  : "border-[#E2DED5] bg-white text-[#6B7280] line-through"
                              }`}
                            >
                              L1 · Local Authority
                            </span>
                            <span className="text-[#991B1B]">→</span>
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                (selectedGrievance.escalationLevel ?? 1) === 2
                                  ? "border-[#B45309] bg-[#B45309] text-white"
                                  : (selectedGrievance.escalationLevel ?? 1) < 2
                                  ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                                  : "border-[#E2DED5] bg-white text-[#6B7280] line-through"
                              }`}
                            >
                              L2 · Tahsil Supervisor
                            </span>
                            <span className="text-[#991B1B]">→</span>
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                (selectedGrievance.escalationLevel ?? 1) >= 3
                                  ? "border-[#133B6B] bg-[#133B6B] text-white"
                                  : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                              }`}
                            >
                              L3 · District Collector
                            </span>
                          </div>
                          {selectedGrievance.resolutionNote && (
                            <p className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
                              <strong>District Resolution Note:</strong>{" "}
                              {selectedGrievance.resolutionNote}
                            </p>
                          )}
                          <p className="caption-5 text-[#991B1B]">
                            Give your exact reopen reason by <strong>Audio / Voice</strong> (Marathi, Hindi, or English) or <strong>Text</strong>. Direct access moves immediately to the <strong>District Authority</strong> (even if previously held by PWD or a lower department), keeping the same {selectedGrievance.id} ID, original filing date, evidence, and previous deadlines.
                          </p>
                        </div>

                        {/* Simulated Calendar for Extension 07 Demo Check */}
                        <div className="rounded-md border border-[#FECACA] bg-white p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <label htmlFor="citizen-sim-date" className="font-mono font-bold text-[#0B2545] text-[11px]">
                            Simulated Clock Calendar:
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              id="citizen-sim-date"
                              type="date"
                              value={citizenSimDate}
                              onChange={(e) => setCitizenSimDate(e.target.value)}
                              className="h-8 rounded border border-[#D1CCC0] bg-[#F7F5F0] px-2 font-mono text-[11px] text-[#0B2545]"
                            />
                            {[1, 2, 3].map((days) => (
                              <button
                                key={days}
                                type="button"
                                onClick={() => {
                                  const base = citizenSimDate
                                    ? new Date(`${citizenSimDate}T12:00:00Z`)
                                    : new Date();
                                  base.setUTCDate(base.getUTCDate() + days);
                                  setCitizenSimDate(base.toISOString().slice(0, 10));
                                }}
                                className="h-8 px-2 rounded border border-[#D1CCC0] bg-[#F7F5F0] hover:bg-[#EFECE6] font-mono text-[10px] font-bold text-[#0B2545] cursor-pointer"
                              >
                                +{days}d
                              </button>
                            ))}
                            {citizenSimDate && (
                              <button
                                type="button"
                                onClick={() => setCitizenSimDate("")}
                                className="h-8 px-2 rounded border border-[#FECACA] bg-[#FEF2F2] font-mono text-[10px] font-bold text-[#B91C1C] cursor-pointer"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCitizenReplyError("");
                              setReplyDialogState({ open: true, mode: "VOICE" });
                            }}
                            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-[#133B6B] hover:bg-[#0B2545] text-white text-xs font-bold cursor-pointer"
                          >
                            <Microphone size={14} weight="bold" />
                            <span>Reopen with Audio / Voice</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCitizenReplyError("");
                              setReplyDialogState({ open: true, mode: "TEXT" });
                            }}
                            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#0B2545] bg-white hover:bg-[#F7F5F0] text-[#0B2545] text-xs font-bold cursor-pointer"
                          >
                            <NotePencil size={14} weight="bold" />
                            <span>Write Detailed Reason</span>
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={disputeReason}
                          onChange={(e) => setDisputeReason(e.target.value)}
                          placeholder="Or write directly what is still broken (for example: Pipe started leaking again after repair)"
                          className="w-full rounded-md border border-[#FECACA] bg-white px-3 py-2 text-xs text-[#18181B] placeholder:text-[#71717A] focus:border-[#B91C1C] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={reopeningId === selectedGrievance.id}
                          onClick={() => void handleDisputeReopen(selectedGrievance.id)}
                          className="w-full min-h-10 px-3 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 text-white button-sm cursor-pointer transition-colors"
                        >
                          {reopeningId === selectedGrievance.id
                            ? "Reopening & Escalating Case…"
                            : `Issue Not Fixed — Reopen & Escalate to ${
                                (selectedGrievance.escalationLevel ?? 1) <= 1 ? "Tahsil" : "District"
                              }`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {session?.email && <ChangePasswordCard userEmail={session.email} />}
        </main>
      </CitizenAuthGate>

      {selectedGrievance && replyDialogState.open && (
        <CitizenReplyDialog
          key={`${selectedGrievance.id}-${replyDialogState.mode}`}
          open={replyDialogState.open}
          ticketId={selectedGrievance.id}
          officerName={selectedGrievance.assignedAuthorityName}
          officerQuestion={
            isResolvedTicket(selectedGrievance.status)
              ? "Your grievance was marked resolved by the District Authority. If the problem is still not fixed or you want to add new details, reply below — your ticket will be reopened and updated under the same reference number."
              : extractOfficerReplyPrompt(selectedGrievance)
          }
          initialMode={replyDialogState.mode}
          submitting={citizenReplyBusy}
          errorMsg={citizenReplyError}
          onClose={() => {
            setReplyDialogState({ open: false, mode: "TEXT" });
            setCitizenReplyError("");
          }}
          onSubmit={(payload) => handleCitizenReplySubmit(selectedGrievance, payload)}
        />
      )}

      <GovFooter />
    </div>
  );
}
