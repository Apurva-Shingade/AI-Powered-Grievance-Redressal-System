"use client";

import { Fragment } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { PanelLeftClose, PanelLeftOpen, Slash } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { useSidebar } from "@/components/ui/sidebar";

const ROUTE_BREADCRUMBS: Record<string, { title: string; link: string }[]> = {
  "/admin": [
    { title: "District Authority", link: "/admin" },
    { title: "Command Center", link: "/admin" },
  ],
  "/admin/dashboard": [
    { title: "District Authority", link: "/admin" },
    { title: "Triage & Hierarchy", link: "/admin/dashboard" },
  ],
  "/admin/map": [
    { title: "District Authority", link: "/admin" },
    { title: "Spatial Hotspot Map", link: "/admin/map" },
  ],
  "/admin/analytics": [
    { title: "District Authority", link: "/admin" },
    { title: "Demand Forecasting", link: "/admin/analytics" },
  ],
};

export default function AdminHeader() {
  const pathname = usePathname();
  const { open, openMobile, isMobile, toggleSidebar } = useSidebar();
  const sidebarOpen = isMobile ? openMobile : open;

  const items = ROUTE_BREADCRUMBS[pathname] ?? [
    { title: "District Authority", link: "/admin" },
    { title: "Command Center", link: pathname },
  ];

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/80 backdrop-blur-xl px-3 md:px-5">
      <div className="flex min-w-0 flex-1 items-center">
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 -ml-1 cursor-pointer"
          aria-label="Toggle sidebar"
          aria-expanded={sidebarOpen}
          onClick={toggleSidebar}
        >
          {sidebarOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
        </button>
        <Separator orientation="vertical" className="mr-3 ml-1.5 data-vertical:h-4 data-vertical:self-center" />
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {items.map((item, index) => (
              <Fragment key={`${item.title}-${index}`}>
                {index < items.length - 1 ? (
                  <>
                    <BreadcrumbItem className="hidden md:block">
                      <BreadcrumbLink render={<Link href={item.link} />} className="text-slate-500 hover:text-indigo-700">
                        {item.title}
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden md:block text-slate-400">
                      <Slash className="size-3" />
                    </BreadcrumbSeparator>
                  </>
                ) : (
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage className="truncate font-bold text-slate-900">
                      {item.title}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      <div className="flex items-center gap-2">
        <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 font-mono text-[11px] font-semibold text-indigo-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          STANDALONE SIM MODE
        </span>
        <Link
          href="/user"
          className="inline-flex items-center h-8 px-3 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 text-xs font-semibold text-slate-700 transition-colors"
        >
          Citizen Portal
        </Link>
      </div>
    </header>
  );
}
