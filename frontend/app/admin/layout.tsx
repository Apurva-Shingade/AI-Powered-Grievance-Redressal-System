"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "@phosphor-icons/react";
import GovHeader from "@/components/GovHeader";
import GovFooter from "@/components/GovFooter";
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
      <div className="min-h-screen bg-[#F7F5F0] text-[#1F2937] flex flex-col">
        <GovHeader />

        <div className="border-b border-[#E2DED5] bg-[#FCFBFA] px-4 md:px-8 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#133B6B]">
            <ShieldCheck size={15} weight="regular" />
            <span>3-Tier Administrative Authentication · Provisioned Officer Login Only</span>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-xs font-semibold text-[#0B2545]"
          >
            <ArrowLeft size={13} weight="regular" />
            <span>Public Overview</span>
          </Link>
        </div>

        <main id="main-content" className="flex-1 flex items-center justify-center px-4 py-10">
          <SpotlightCard
            theme="light"
            spotlightColor="#133B6B"
            intensity={0.05}
            borderGlow={0.2}
            className="w-full max-w-xl !rounded-2xl border border-[#E2DED5] !bg-white !shadow-xs !p-6 sm:!p-8"
          >
            <AdminLoginCard />
          </SpotlightCard>
        </main>

        <GovFooter />
      </div>
    );
  }

  return (
    <div className="min-h-screen max-w-full overflow-x-clip bg-[#F7F5F0] text-[#1F2937] flex flex-col">
      <GovHeader />

      <div className="relative flex flex-1 min-h-0 min-w-0 max-w-full overflow-x-clip">
        <SidebarProvider
          defaultOpen={true}
          className="min-h-0 min-w-0 max-w-full flex-1 bg-[#F7F5F0] text-[#1F2937] [&_[data-slot=sidebar-container]]:!sticky [&_[data-slot=sidebar-container]]:!top-0 [&_[data-slot=sidebar-container]]:!h-screen [&_[data-slot=sidebar-gap]]:!hidden"
          style={{ "--sidebar-width-icon": "2.75rem" } as CSSProperties}
        >
          <AdminSidebar session={session} />

          <SidebarInset
            id="main-content"
            tabIndex={-1}
            className="bg-[#F7F5F0] min-h-0 min-w-0 max-w-full overflow-x-clip outline-none md:border-l md:border-[#E2DED5] flex flex-col"
          >
            <AdminHeader session={session} />
            <div
              data-slot="page-scroller"
              className="flex min-h-0 min-w-0 max-w-full flex-1 flex-col overflow-x-clip p-4 sm:p-5 md:p-8"
            >
              {children}
            </div>
            <GovFooter />
          </SidebarInset>
        </SidebarProvider>
      </div>
    </div>
  );
}
