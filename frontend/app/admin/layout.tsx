"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "@phosphor-icons/react";
import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminHeader from "@/components/admin/AdminHeader";
import AdminLoginCard from "@/components/admin/AdminLoginCard";
import SpotlightCard from "@/components/SpotlightCard";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useAdminSession } from "@/lib/admin-auth";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = useAdminSession();

  if (!session) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] text-[#18181B] flex flex-col">
        {/* Dedicated Admin Portal Header (Separate from Citizen Navbar) */}
        <header className="h-16 border-b border-[#E4E4E7] bg-white px-4 md:px-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#18181B] text-white font-mono text-sm font-bold">
              S
            </span>
            <div>
              <span className="text-base font-extrabold text-[#18181B] block leading-none">
                SamadhanAI Admin
              </span>
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                3-Tier Administrative Authentication
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F4F4F5] border border-[#E4E4E7] font-mono text-xs font-semibold text-[#52525B]">
              <ShieldCheck size={14} weight="regular" className="text-[#1D4ED8]" />
              Provisioned Officer Login Only
            </span>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-sm font-semibold text-[#18181B]"
            >
              <ArrowLeft size={14} weight="regular" />
              <span>Public Overview</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-10">
          <SpotlightCard
            theme="light"
            spotlightColor="#1D4ED8"
            intensity={0.05}
            borderGlow={0.2}
            className="w-full max-w-xl !rounded-2xl border border-[#E4E4E7] !bg-white !shadow-xs !p-6 sm:!p-8"
          >
            <AdminLoginCard />
          </SpotlightCard>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#18181B]">
      <SidebarProvider
        defaultOpen={true}
        className="h-dvh bg-[#FAFAFA] text-[#18181B]"
        style={{ "--sidebar-width-icon": "2.5rem" } as CSSProperties}
      >
        <a
          href="#admin-main-content"
          className="bg-white ring-[#1D4ED8] sr-only rounded-md px-3 py-2 text-sm font-semibold border border-[#E4E4E7] focus:not-sr-only focus:absolute focus:top-2 focus:start-2 focus:z-50 focus:ring-2"
        >
          Skip to content
        </a>

        <AdminSidebar session={session} />

        <SidebarInset
          id="admin-main-content"
          tabIndex={-1}
          className="bg-[#FAFAFA] min-h-0 min-w-0 overflow-hidden outline-none md:border-l md:border-[#E4E4E7]"
        >
          <AdminHeader session={session} />
          <div
            data-slot="page-scroller"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-5 md:p-8"
          >
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}
