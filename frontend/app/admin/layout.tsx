"use client";

import { useMemo, useSyncExternalStore, type CSSProperties } from "react";
import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminHeader from "@/components/admin/AdminHeader";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { getAdminSession, type AdminSession } from "@/lib/admin-auth";

const STANDALONE_OFFICER_SESSION: AdminSession = {
  token: "demo-standalone-officer",
  role: "admin",
  subject: "collector.apex@district.gov.in",
};

function subscribeStorage(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function getSerializedSession(): string {
  const s = getAdminSession();
  return JSON.stringify(s ?? STANDALONE_OFFICER_SESSION);
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const rawSession = useSyncExternalStore(
    subscribeStorage,
    getSerializedSession,
    () => JSON.stringify(STANDALONE_OFFICER_SESSION)
  );

  const session = useMemo<AdminSession>(() => {
    try {
      return JSON.parse(rawSession) as AdminSession;
    } catch {
      return STANDALONE_OFFICER_SESSION;
    }
  }, [rawSession]);

  return (
    <SidebarProvider
      defaultOpen={true}
      className="h-dvh bg-[#F8FAFC] text-slate-900"
      style={{ "--sidebar-width-icon": "2.375rem" } as CSSProperties}
    >
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#F8FAFC]">
        <div className="absolute -top-24 -left-16 h-[420px] w-[420px] rounded-full bg-indigo-100/70 blur-3xl" />
        <div className="absolute top-20 right-[-8%] h-[380px] w-[380px] rounded-full bg-violet-100/60 blur-3xl" />
        <div className="absolute bottom-[-10%] left-[25%] h-[400px] w-[400px] rounded-full bg-emerald-100/50 blur-3xl" />
      </div>

      <a
        href="#admin-main-content"
        className="bg-white ring-indigo-500 sr-only rounded-lg px-3 py-2 text-sm font-semibold shadow focus:not-sr-only focus:absolute focus:top-2 focus:start-2 focus:z-50 focus:ring-2"
      >
        Skip to content
      </a>

      <AdminSidebar session={session} />

      <SidebarInset
        id="admin-main-content"
        tabIndex={-1}
        className="bg-transparent min-h-0 min-w-0 overflow-hidden outline-none"
      >
        <AdminHeader />
        <div
          data-slot="page-scroller"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-4 md:p-6"
        >
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
