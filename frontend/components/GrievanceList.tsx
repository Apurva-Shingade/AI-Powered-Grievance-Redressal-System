"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export interface Grievance {
  id: number;
  description: string;
  status: string;
  category?: string;
  priority?: string;
  region?: string;
  solution?: string;
  created_at?: string;
  root_incident_id?: number | null;
  incident_root_grievance_id?: number | null;
  duplicate_score?: number | null;
}

interface GrievanceListProps {
  grievances: Grievance[];
}

export default function GrievanceList({ grievances }: GrievanceListProps) {
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const getStatusStyle = (status: string) => {
    switch (status.toLowerCase()) {
      case "resolved":
        return "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]";
      case "in progress":
        return "bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]";
      case "pending":
        return "bg-[#F6F5F1] text-[#14171A] border-[#CBC7BC]";
      default:
        return "bg-[#FFE4E6] text-[#9F1239] border-[#FECDD3]";
    }
  };

  const getProgressPercent = (status: string) => {
    const s = status.toLowerCase();
    if (s === "resolved") return 100;
    if (s === "in progress") return 60;
    return 25;
  };

  return (
    <div className="border border-[#DCD9D0] bg-white rounded-[4px] divide-y divide-[#DCD9D0] max-h-[540px] overflow-y-auto">
      {grievances.map((g) => {
        const isExpanded = expandedId === g.id;
        const pct = getProgressPercent(g.status);
        const urgent = g.priority === "High" || g.priority === "Critical";

        return (
          <article key={g.id} className="p-4 sm:p-5 hover:bg-[#FAF9F6] transition-colors">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="font-mono font-semibold text-[#14171A]">#{g.id}</span>
                <span className="text-[#525860]">/ {g.category || "General"}</span>
                {g.region && <span className="text-[#525860]">• {g.region}</span>}
              </div>

              <span
                className={`font-mono text-[11px] font-medium px-2 py-0.5 rounded-[4px] border ${getStatusStyle(
                  g.status
                )}`}
              >
                {g.status}
              </span>
            </div>

            <p className="text-sm text-[#14171A] leading-relaxed mb-3">{g.description}</p>
            {g.incident_root_grievance_id && g.incident_root_grievance_id !== g.id && (
              <div className="mb-3 rounded-[4px] border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 font-mono text-[11px] text-[#92400E]">
                Linked to Root Incident #{g.incident_root_grievance_id}
                {typeof g.duplicate_score === "number" ? ` · ${Math.round(g.duplicate_score * 100)}% match` : ""}
              </div>
            )}

            {/* Minimal 2px SLA rule */}
            <div className="h-0.5 w-full bg-[#ECEAE3] mb-3">
              <div
                className={`h-full transition-all duration-300 ${
                  pct === 100 ? "bg-[#154D3E]" : pct >= 60 ? "bg-[#B45309]" : "bg-[#14171A]"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#525860]">
              <div className="flex items-center gap-4">
                <span className={urgent ? "text-[#9F1239] font-semibold" : ""}>
                  Priority: {g.priority || "Normal"}
                </span>
                {g.created_at && (
                  <span className="font-mono">
                    {new Date(g.created_at).toLocaleDateString()}
                  </span>
                )}
              </div>

              {g.solution && (
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : g.id)}
                  className="inline-flex items-center gap-1 font-medium text-[#154D3E] hover:underline cursor-pointer"
                >
                  {isExpanded ? "Hide Action Plan" : "Action Plan"}
                  {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              )}
            </div>

            {g.solution && isExpanded && (
              <div className="mt-3 rounded-[4px] border border-[#DCD9D0] bg-[#FAF9F6] p-3 text-xs text-[#14171A] whitespace-pre-line leading-relaxed">
                {g.solution.replace(/\*\*/g, "")}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
