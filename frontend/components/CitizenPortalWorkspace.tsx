"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  MapPin,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

import Navbar from "@/components/Navbar";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import GradientText from "@/components/GradientText";
import RotatingText from "@/components/RotatingText";
import CountUp from "@/components/CountUp";
import AnimatedList, { type AnimatedListItem } from "@/components/AnimatedList";
import GrievanceForm from "@/components/GrievanceForm";
import {
  useGrievancesStore,
  type GrievanceTier,
  type SimulatedGrievance,
} from "@/lib/grievance-store";

const FILTER_TABS: { key: "ALL" | GrievanceTier; label: string }[] = [
  { key: "ALL", label: "All Records" },
  { key: "TYPE_1_SENSITIVE", label: "Type 1 · Sensitive (Rank #1)" },
  { key: "TYPE_2_AUTOMATED", label: "Type 2 · AI Auto-Dispatched" },
  { key: "TYPE_3_INVALID", label: "Type 3 · Filtered Notice" },
];

export default function CitizenPortalWorkspace() {
  const grievances = useGrievancesStore();
  const [tierFilter, setTierFilter] = useState<"ALL" | GrievanceTier>("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const counts = useMemo(
    () => ({
      total: grievances.length,
      type1: grievances.filter((g) => g.tier === "TYPE_1_SENSITIVE").length,
      type2: grievances.filter((g) => g.tier === "TYPE_2_AUTOMATED").length,
      type3: grievances.filter((g) => g.tier === "TYPE_3_INVALID").length,
    }),
    [grievances]
  );

  const filteredGrievances = useMemo(() => {
    if (tierFilter === "ALL") return grievances;
    return grievances.filter((g) => g.tier === tierFilter);
  }, [grievances, tierFilter]);

  const selectedGrievance = useMemo(
    () =>
      filteredGrievances.find((g) => g.id === selectedId) ??
      filteredGrievances[0] ??
      null,
    [filteredGrievances, selectedId]
  );

  const listItems: AnimatedListItem[] = useMemo(
    () =>
      filteredGrievances.map((g) => ({
        id: g.id,
        title: `${g.id} · ${g.title}`,
        description: `${g.ward} • ${g.assignedAuthorityName}`,
        meta: g.status,
      })),
    [filteredGrievances]
  );

  const getBadgeStyle = (g: SimulatedGrievance) => {
    if (g.status === "Resolved") {
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    }
    if (g.tier === "TYPE_1_SENSITIVE") {
      return "bg-rose-50 text-rose-700 border-rose-200";
    }
    if (g.tier === "TYPE_2_AUTOMATED") {
      return "bg-indigo-50 text-indigo-700 border-indigo-200";
    }
    return "bg-amber-50 text-amber-800 border-amber-200";
  };

  return (
    <div className="relative min-h-screen bg-[#F8FAFC] text-slate-900 overflow-x-clip">
      <Navbar />

      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute -top-28 -left-20 h-[460px] w-[460px] rounded-full bg-indigo-100/75 blur-3xl" />
        <div className="absolute top-24 right-[-8%] h-[420px] w-[420px] rounded-full bg-violet-100/65 blur-3xl" />
        <div className="absolute bottom-[-10%] left-[30%] h-[440px] w-[440px] rounded-full bg-emerald-100/55 blur-3xl" />
      </div>

      <section className="relative border-b border-slate-200/80 bg-white/55 backdrop-blur-md overflow-hidden">
        <div className="pointer-events-none absolute inset-0 opacity-45">
          <DotGrid
            dotSize={3}
            gap={26}
            baseColor="#CBD5E1"
            activeColor="#4F46E5"
            opacity={0.6}
            fade={0.5}
            mouseInteraction
            clickShock={false}
          />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 py-8 lg:py-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/90 border border-indigo-200/80 text-xs font-semibold text-indigo-700 shadow-2xs">
              <Sparkles size={13} className="text-violet-600" />
              <span>Citizen Intake & 3-Tier AI Grievance Triage</span>
            </div>

            <SplitText
              text="Citizen Grievance Portal"
              tag="h1"
              trigger="load"
              splitType="words"
              effect="rise"
              delay={20}
              duration={0.45}
              textAlign="left"
              className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900"
            />

            <div className="flex flex-wrap items-center gap-2 text-sm sm:text-base font-semibold text-slate-600">
              <GradientText
                colors={["#4F46E5", "#7C3AED", "#0891B2"]}
                animationSpeed={6}
              >
                Real-time routing across
              </GradientText>
              <RotatingText
                texts={[
                  "Type 1 · District Authority (Rank #1)",
                  "Type 2 · AI Self-Automated SLA",
                  "Type 3 · Noise Filter Guardrail",
                ]}
                effect="slide"
                rotationInterval={2600}
                highlight
                highlightColor="#EEF2FF"
                mainClassName="text-xs sm:text-sm font-bold text-indigo-700 rounded-lg border border-indigo-200/80"
              />
            </div>
          </div>

          <Link
            href="/admin"
            className="self-start lg:self-end inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <span>Inspect in Officer Command</span>
            <ArrowUpRight size={15} />
          </Link>
        </div>
      </section>

      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-8 space-y-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Logged
            </span>
            <div className="font-mono text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1 tabular-nums">
              <CountUp to={counts.total} duration={0.8} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Active citizen ledger</p>
          </div>

          <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-rose-200/80 p-4 sm:p-5 shadow-2xs">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-rose-700">
              Type 1 · Sensitive
            </span>
            <div className="font-mono text-2xl sm:text-3xl font-extrabold text-rose-700 mt-1 tabular-nums">
              <CountUp to={counts.type1} duration={0.8} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Escalated to Rank #1</p>
          </div>

          <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-emerald-200/80 p-4 sm:p-5 shadow-2xs">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              Type 2 · AI Handled
            </span>
            <div className="font-mono text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              <CountUp to={counts.type2} duration={0.8} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Auto-dispatched work orders</p>
          </div>

          <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-amber-200/80 p-4 sm:p-5 shadow-2xs">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-700">
              Type 3 · Filtered
            </span>
            <div className="font-mono text-2xl sm:text-3xl font-extrabold text-amber-700 mt-1 tabular-nums">
              <CountUp to={counts.type3} duration={0.8} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Archived noise / accidental</p>
          </div>
        </div>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              File & Evaluate New Grievance
            </h2>
            <span className="font-mono text-xs text-slate-500">
              3-Tier AI Classifier: Sensitive · Self-Automated · Invalid Filter
            </span>
          </div>
          <GrievanceForm onSubmitted={(g) => setSelectedId(g.id)} />
        </section>

        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">
                My Submitted Grievances
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live status updates synced with District Authority & Subordinate Departments
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTierFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    tierFilter === tab.key
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white border-transparent shadow-xs"
                      : "bg-white/85 text-slate-600 border-slate-200 hover:border-indigo-300"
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
                  maxHeight={460}
                  gap={10}
                  accentColor="#4F46E5"
                  onItemSelect={(_, index) => {
                    const picked = filteredGrievances[index];
                    if (picked) setSelectedId(picked.id);
                  }}
                  renderItem={(_, index, isSelected) => {
                    const g = filteredGrievances[index];
                    if (!g) return null;
                    return (
                      <div
                        className={`rounded-2xl border p-4 transition-all bg-white/90 backdrop-blur-md ${
                          isSelected || selectedGrievance?.id === g.id
                            ? "border-indigo-400 shadow-md ring-2 ring-indigo-500/15"
                            : "border-slate-200/85 hover:border-indigo-200"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-slate-900">{g.id}</span>
                            <span className="text-slate-400">•</span>
                            <span className="font-semibold text-indigo-700">{g.category}</span>
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${getBadgeStyle(
                              g
                            )}`}
                          >
                            {g.status}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-slate-900 line-clamp-1">
                          {g.title}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={12} className="text-indigo-500" />
                            {g.ward}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-slate-700">
                            {g.assignedRank > 0
                              ? `Rank #${g.assignedRank} · ${g.assignedAuthorityName}`
                              : g.assignedAuthorityName}
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white/85 p-8 text-center text-sm text-slate-500">
                  No submissions match the selected tier filter.
                </div>
              )}
            </div>

            <div className="lg:col-span-5">
              {selectedGrievance && (
                <div className="rounded-2xl bg-white/85 backdrop-blur-xl border border-slate-200/85 p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-3">
                    <div>
                      <span className="font-mono text-xs font-bold text-indigo-700">
                        {selectedGrievance.id} · {selectedGrievance.tierLabel}
                      </span>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">
                        {selectedGrievance.category}
                      </h3>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold px-2.5 py-1 rounded-full border ${getBadgeStyle(
                        selectedGrievance
                      )}`}
                    >
                      {selectedGrievance.status}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {selectedGrievance.description}
                  </p>

                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Assigned Body</span>
                      <span className="font-bold text-slate-900 text-right">
                        {selectedGrievance.assignedRank > 0
                          ? `Rank #${selectedGrievance.assignedRank} · `
                          : ""}
                        {selectedGrievance.assignedAuthorityName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Location Pin</span>
                      <span className="font-mono font-semibold text-slate-800">
                        {selectedGrievance.latitude.toFixed(4)}° N,{" "}
                        {selectedGrievance.longitude.toFixed(4)}° E
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">SLA Target</span>
                      <span className="font-semibold text-emerald-700">
                        {selectedGrievance.slaEta}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-indigo-200/70 bg-indigo-50/60 p-3.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-800">
                      {selectedGrievance.tier === "TYPE_1_SENSITIVE" ? (
                        <ShieldAlert size={14} className="text-rose-600" />
                      ) : selectedGrievance.tier === "TYPE_2_AUTOMATED" ? (
                        <Bot size={14} className="text-emerald-600" />
                      ) : (
                        <AlertTriangle size={14} className="text-amber-600" />
                      )}
                      <span>AI Triage Decision & Action Plan</span>
                    </div>
                    <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                      {selectedGrievance.actionPlan}
                    </p>
                  </div>

                  {selectedGrievance.transferHistory.length > 0 && (
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3.5 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                        <CheckCircle2 size={14} />
                        <span>Rank #1 Collectorate Transfer Log</span>
                      </div>
                      {selectedGrievance.transferHistory.map((tr, i) => (
                        <div key={i} className="text-xs text-slate-700">
                          Moved from <strong>{tr.from}</strong> → <strong>{tr.to}</strong>
                          <div className="text-[11px] text-slate-500 mt-0.5">{tr.note}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
