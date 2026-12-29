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
} from "lucide-react";

import Navbar from "@/components/Navbar";
import GovFooter from "@/components/GovFooter";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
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
  { key: "TYPE_3_INVALID", label: "Type 3 · District Manual Review" },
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
      return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
    }
    if (g.tier === "TYPE_1_SENSITIVE") {
      return "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]";
    }
    if (g.tier === "TYPE_2_AUTOMATED") {
      return "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";
    }
    return "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]";
  };

  return (
    <div className="relative min-h-screen bg-[#F7F5F0] text-[#1F2937] overflow-x-clip flex flex-col">
      <Navbar />

      {/* Top Portal Banner with DotGrid */}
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

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 pt-8 sm:pt-10 pb-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center gap-3 font-mono text-xs font-bold uppercase tracking-wider text-[#133B6B]">
              <span className="inline-block h-px w-6 bg-[#0B2545]" />
              <span>Citizen Intake &amp; 3-Tier AI Triage</span>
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
              className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#0B2545]"
            />

            <div className="flex flex-wrap items-center gap-2 text-base font-bold text-[#1F2937]">
              <span>Live routing across</span>
              <RotatingText
                texts={[
                  "Type 1 · District Authority (Rank #1)",
                  "Type 2 · AI Self-Automated Work Orders",
                  "Type 3 · Polite Invalid Filter",
                ]}
                effect="slide"
                rotationInterval={2600}
                highlight
                highlightColor="#EBF2FA"
                mainClassName="text-sm sm:text-base font-bold text-[#0B2545] rounded-md border border-[#E2DED5]"
              />
            </div>
          </div>

          <Link
            href="/admin"
            className="self-start lg:self-end inline-flex items-center gap-2 h-11 px-5 rounded-md bg-[#0B2545] hover:bg-[#133B6B] text-white text-sm font-bold transition-colors"
          >
            <span>Inspect in Officer Command</span>
            <ArrowUpRight size={16} />
          </Link>
        </div>
      </section>

      <main id="main-content" className="max-w-7xl w-full mx-auto flex-1 px-4 sm:px-8 py-10 space-y-10">
        {/* 4-Column Tabular KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E2DED5] bg-[#E2DED5] gap-px rounded-lg overflow-hidden shadow-xs">
          <div className="bg-white p-5">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#4B5563]">
              Total Logged
            </span>
            <div className="font-mono text-3xl font-extrabold text-[#0B2545] mt-1 tabular-nums">
              <CountUp to={counts.total} duration={0.8} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">Active citizen ledger</p>
          </div>

          <div className="bg-white p-5">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
              Type 1 · Sensitive
            </span>
            <div className="font-mono text-3xl font-extrabold text-[#B91C1C] mt-1 tabular-nums">
              <CountUp to={counts.type1} duration={0.8} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">Escalated to Rank #1</p>
          </div>

          <div className="bg-white p-5">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#138808]">
              Type 2 · AI Handled
            </span>
            <div className="font-mono text-3xl font-extrabold text-[#138808] mt-1 tabular-nums">
              <CountUp to={counts.type2} duration={0.8} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">Auto work orders dispatched</p>
          </div>

          <div className="bg-white p-5">
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
              Type 3 · Manual Review
            </span>
            <div className="font-mono text-3xl font-extrabold text-[#B45309] mt-1 tabular-nums">
              <CountUp to={counts.type3} duration={0.8} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">Pending District assessment</p>
          </div>
        </div>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-2xl font-extrabold tracking-tight text-[#0B2545]">
              File &amp; Evaluate New Grievance
            </h2>
            <span className="font-mono text-xs font-semibold text-[#4B5563]">
              Sensitive · Self-Automated · Invalid Filter
            </span>
          </div>
          <GrievanceForm onSubmitted={(g) => setSelectedId(g.id)} />
        </section>

        <section className="space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight text-[#0B2545]">
                My Submitted Grievances
              </h2>
              <p className="text-sm text-[#4B5563] mt-0.5">
                Live status updates synced with District Authority &amp; Subordinate Departments
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#D1CCC0] bg-white p-1">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTierFilter(tab.key)}
                  className={`px-3.5 py-2 rounded-md text-xs sm:text-[13px] font-semibold transition-colors cursor-pointer ${
                    tierFilter === tab.key
                      ? "bg-[#0B2545] text-white"
                      : "text-[#4B5563] hover:bg-[#EFECE6] hover:text-[#0B2545]"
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
                  maxHeight={480}
                  gap={10}
                  radius={8}
                  accentColor="#133B6B"
                  onItemSelect={(_, index) => {
                    const picked = filteredGrievances[index];
                    if (picked) setSelectedId(picked.id);
                  }}
                  renderItem={(_, index, isSelected) => {
                    const g = filteredGrievances[index];
                    if (!g) return null;
                    return (
                      <div
                        className={`rounded-lg border p-4 sm:p-5 transition-colors bg-white ${
                          isSelected || selectedGrievance?.id === g.id
                            ? "border-[#0B2545] border-l-4 border-l-[#133B6B]"
                            : "border-[#E2DED5] hover:border-[#D1CCC0]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2 text-xs sm:text-sm">
                            <span className="font-mono font-bold text-[#0B2545]">{g.id}</span>
                            <span className="text-[#D1CCC0]">/</span>
                            <span className="font-semibold text-[#133B6B]">{g.category}</span>
                          </div>
                          <span
                            className={`font-mono text-xs font-semibold px-2.5 py-0.5 rounded-md border ${getBadgeStyle(
                              g
                            )}`}
                          >
                            {g.status}
                          </span>
                        </div>

                        <p className="text-base font-bold text-[#0B2545] line-clamp-1">
                          {g.title}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-[#4B5563]">
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin size={13} className="text-[#133B6B]" />
                            {g.ward}
                          </span>
                          <span className="font-mono text-xs font-semibold text-[#0B2545]">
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
                <div className="rounded-lg border border-[#E2DED5] bg-white p-8 text-center text-base text-[#4B5563]">
                  No submissions match the selected tier filter.
                </div>
              )}
            </div>

            <div className="lg:col-span-5">
              {selectedGrievance && (
                <div className="rounded-lg bg-white border border-[#E2DED5] p-6 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DED5] pb-3.5">
                    <div>
                      <span className="font-mono text-xs font-bold text-[#133B6B]">
                        {selectedGrievance.id} · {selectedGrievance.tierLabel}
                      </span>
                      <h3 className="text-lg font-extrabold text-[#0B2545] mt-0.5">
                        {selectedGrievance.category}
                      </h3>
                    </div>
                    <span
                      className={`font-mono text-xs font-semibold px-2.5 py-1 rounded-md border ${getBadgeStyle(
                        selectedGrievance
                      )}`}
                    >
                      {selectedGrievance.status}
                    </span>
                  </div>

                  <p className="text-[15px] text-[#4B5563] leading-relaxed">
                    {selectedGrievance.description}
                  </p>

                  <div className="rounded-md bg-[#F7F5F0] border border-[#E2DED5] p-4 space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#4B5563]">Assigned Body</span>
                      <span className="font-bold text-[#0B2545] text-right">
                        {selectedGrievance.assignedRank > 0
                          ? `Rank #${selectedGrievance.assignedRank} · `
                          : ""}
                        {selectedGrievance.assignedAuthorityName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#4B5563]">Location Pin</span>
                      <span className="font-mono text-xs font-semibold text-[#133B6B]">
                        {selectedGrievance.latitude.toFixed(4)}° N,{" "}
                        {selectedGrievance.longitude.toFixed(4)}° E
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#4B5563]">SLA Target</span>
                      <span className="font-bold text-[#138808]">
                        {selectedGrievance.slaEta}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-md border border-[#BFDBFE] bg-[#EBF2FA] p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B2545]">
                      {selectedGrievance.tier === "TYPE_1_SENSITIVE" ? (
                        <ShieldAlert size={15} className="text-[#B91C1C]" />
                      ) : selectedGrievance.tier === "TYPE_2_AUTOMATED" ? (
                        <Bot size={15} className="text-[#138808]" />
                      ) : (
                        <AlertTriangle size={15} className="text-[#B45309]" />
                      )}
                      <span>AI Triage Decision &amp; Action Plan</span>
                    </div>
                    <p className="text-sm text-[#1F2937] whitespace-pre-line leading-relaxed">
                      {selectedGrievance.actionPlan}
                    </p>
                  </div>

                  {selectedGrievance.transferHistory.length > 0 && (
                    <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-2">
                      <div className="flex items-center gap-1.5 text-sm font-bold text-[#138808]">
                        <CheckCircle2 size={15} />
                        <span>Rank #1 Collectorate Transfer Log</span>
                      </div>
                      {selectedGrievance.transferHistory.map((tr, i) => (
                        <div key={i} className="text-sm text-[#1F2937]">
                          Moved from <strong>{tr.from}</strong> → <strong>{tr.to}</strong>
                          <div className="text-xs text-[#4B5563] mt-0.5">{tr.note}</div>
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

      <GovFooter />
    </div>
  );
}
