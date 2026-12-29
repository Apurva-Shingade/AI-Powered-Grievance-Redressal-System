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
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
              Type 1 · Escalations
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
              <ShieldAlert size={16} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-[#0B2545] tabular-nums">
              <CountUp to={type1Count} duration={0.9} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">
              District Authority Rank #1 queue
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
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#138808]">
              Type 2 · AI Handled
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#ECFDF5] text-[#138808] border border-[#A7F3D0]">
              <Bot size={16} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-[#0B2545] tabular-nums">
              <CountUp to={type2Count} duration={0.9} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">
              Self-automated local work orders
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
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
              Type 3 · Manual Review Queue
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
              <Filter size={16} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-[#0B2545] tabular-nums">
              <CountUp to={type3Count} duration={0.9} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">
              Unconscious / accidental inputs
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
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#133B6B]">
              SLA Compliance
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#EBF2FA] text-[#133B6B] border border-[#BFDBFE]">
              <CheckCircle2 size={16} />
            </span>
          </div>
          <div>
            <div className="font-mono text-3xl font-extrabold text-[#0B2545] tabular-nums">
              <CountUp to={slaCompliancePct} suffix="%" duration={1} />
            </div>
            <p className="text-sm text-[#4B5563] mt-1">
              District &amp; subordinate on-time rate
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
      className="kpi-bento-grid"
      rowHeight={156}
      gap={14}
      radius={8}
      theme="light"
      glowColor="#133B6B"
      enableBorderGlow
      enableSpotlight
      enableStars={false}
      enableTilt={false}
      enableMagnetism={false}
      intro={false}
    />
  );
}
