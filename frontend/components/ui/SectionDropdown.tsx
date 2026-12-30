"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

export type SectionDropdownTone =
  | "default"
  | "subtle"
  | "info"
  | "warning"
  | "success"
  | "danger";

interface SectionDropdownProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  defaultOpen?: boolean;
  tone?: SectionDropdownTone;
  className?: string;
  contentClassName?: string;
  headerRight?: ReactNode;
  children: ReactNode;
}

const TONE_WRAPPER: Record<SectionDropdownTone, string> = {
  default: "border-[#E2DED5] bg-white",
  subtle: "border-[#E2DED5] bg-[#F7F5F0]",
  info: "border-[#BFDBFE] bg-[#EFF6FF]",
  warning: "border-[#FDE68A] bg-[#FFFBEB]",
  success: "border-[#A7F3D0] bg-[#ECFDF5]",
  danger: "border-[#FECACA] bg-[#FEF2F2]",
};

const TONE_HEADER_HOVER: Record<SectionDropdownTone, string> = {
  default: "hover:bg-[#F7F5F0]",
  subtle: "hover:bg-[#EFECE6]",
  info: "hover:bg-[#DBEAFE]/70",
  warning: "hover:bg-[#FEF3C7]/80",
  success: "hover:bg-[#D1FAE5]/70",
  danger: "hover:bg-[#FEE2E2]/80",
};

const TONE_TITLE: Record<SectionDropdownTone, string> = {
  default: "text-[#0B2545]",
  subtle: "text-[#0B2545]",
  info: "text-[#1D4ED8]",
  warning: "text-[#92400E]",
  success: "text-[#047857]",
  danger: "text-[#B91C1C]",
};

export default function SectionDropdown({
  title,
  subtitle,
  badge,
  icon,
  defaultOpen = false,
  tone = "default",
  className = "",
  contentClassName = "p-4 sm:p-5",
  headerRight,
  children,
}: SectionDropdownProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={`rounded-lg border shadow-xs overflow-hidden ${TONE_WRAPPER[tone]} ${className}`}
    >
      <div className="flex items-stretch justify-between gap-2">
        <CollapsibleTrigger
          className={`flex-1 min-w-0 flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${TONE_HEADER_HOVER[tone]}`}
        >
          <div className="min-w-0 flex items-center gap-2.5">
            {icon && <span className="shrink-0">{icon}</span>}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-sm font-extrabold tracking-tight ${TONE_TITLE[tone]}`}>
                  {title}
                </span>
                {badge}
              </div>
              {subtitle && (
                <p className="text-xs text-[#4B5563] mt-0.5 line-clamp-1">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <span className="shrink-0 inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#4B5563]">
            <span className="hidden sm:inline">{open ? "Hide" : "Show"}</span>
            <ChevronDown
              size={16}
              className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            />
          </span>
        </CollapsibleTrigger>
        {headerRight && (
          <div className="shrink-0 flex items-center pr-3">{headerRight}</div>
        )}
      </div>

      <CollapsibleContent className={`border-t border-[#E2DED5] ${contentClassName}`}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
