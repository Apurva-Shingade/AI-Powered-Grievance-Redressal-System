"use client";

import { Bot, CheckCircle2, Filter, ShieldAlert } from "lucide-react";
import CountUp from "@/components/CountUp";
import MagicBento, { type MagicBentoItem } from "@/components/MagicBento";

interface OfficerKpiGridProps {
  type1Count: number;
  type2Count: number;
  type3Count: number;
  slaCompliancePct: number;
}

export default function OfficerKpiGrid({
  type1Count,
  type2Count,
  type3Count,
  slaCompliancePct,
}: OfficerKpiGridProps) {
  const items: MagicBentoItem[] = [
    {
      id: "kpi-type1",
      content: (
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-rose-700">
              Type 1 · Escalations
            </span>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 border border-rose-200">
              <ShieldAlert size={15} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-slate-900 tabular-nums">
              <CountUp to={type1Count} duration={0.9} />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              District Authority Rank #1 priority queue
            </p>
          </div>
        </div>
      ),
    },
    {
      id: "kpi-type2",
      content: (
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-indigo-700">
              Type 2 · AI Handled
            </span>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-200">
              <Bot size={15} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-slate-900 tabular-nums">
              <CountUp to={type2Count} duration={0.9} />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Self-automated local field work orders
            </p>
          </div>
        </div>
      ),
    },
    {
      id: "kpi-type3",
      content: (
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-amber-700">
              Type 3 · Filtered Logs
            </span>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600 border border-amber-200">
              <Filter size={15} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-slate-900 tabular-nums">
              <CountUp to={type3Count} duration={0.9} />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Unconscious / accidental inputs archived
            </p>
          </div>
        </div>
      ),
    },
    {
      id: "kpi-sla",
      content: (
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              SLA Compliance
            </span>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-200">
              <CheckCircle2 size={15} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-emerald-700 tabular-nums">
              <CountUp to={slaCompliancePct} suffix="%" duration={1} />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              District & subordinate on-time resolution
            </p>
          </div>
        </div>
      ),
    },
  ];

  return (
    <MagicBento
      items={items}
      columns={4}
      rowHeight={148}
      gap={14}
      radius={16}
      theme="light"
      glowColor="#4F46E5"
      enableBorderGlow
      enableSpotlight
      enableStars={false}
      enableTilt={false}
      enableMagnetism={false}
      intro={false}
    />
  );
}
