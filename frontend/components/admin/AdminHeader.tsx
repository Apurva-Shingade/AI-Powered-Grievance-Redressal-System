"use client";

import { Fragment } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  BarChart3,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Slash,
} from "lucide-react";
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
import { clearAdminSession, type AdminSession } from "@/lib/admin-auth";

const PAGE_LABELS: Record<string, string> = {
  "/admin": "Command Queue",
  "/admin/dashboard": "Triage & Hierarchy",
  "/admin/map": "Spatial Hotspot Map",
  "/admin/analytics": "Demand Forecasting",
};

export default function AdminHeader({ session }: { session: AdminSession }) {
  const pathname = usePathname();
  const router = useRouter();
  const { open, openMobile, isMobile, toggleSidebar } = useSidebar();
  const sidebarOpen = isMobile ? openMobile : open;

  const currentPage = PAGE_LABELS[pathname] ?? "Command Queue";
  const items = [
    { title: session.bodyName, link: "/admin" },
    { title: currentPage, link: pathname },
  ];

  const tierPillStyle =
    session.level === "DISTRICT"
      ? "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]"
      : session.level === "TAHSIL"
      ? "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]"
      : "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]";

  const adminNavLinks = [
    { href: "/admin", label: "Command Queue", icon: LayoutDashboard, active: pathname === "/admin" || pathname === "/admin/dashboard" },
    { href: "/admin/map", label: "Spatial Map", icon: MapIcon, active: pathname === "/admin/map" },
    ...(session.level !== "LOCAL_BODY"
      ? [{ href: "/admin/analytics", label: "Forecasts", icon: BarChart3, active: pathname === "/admin/analytics" }]
      : []),
  ];

  const handleSignOut = () => {
    clearAdminSession();
    router.push("/auth/login/admin");
  };

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#E4E4E7] bg-white px-4 md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] -ml-1 cursor-pointer shrink-0"
          aria-label="Toggle sidebar"
          aria-expanded={sidebarOpen}
          onClick={toggleSidebar}
        >
          {sidebarOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
        </button>

        <Separator orientation="vertical" className="mr-2 ml-0.5 data-vertical:h-4 data-vertical:self-center shrink-0" />

        <Breadcrumb className="min-w-0 text-sm sm:text-[15px]">
          <BreadcrumbList className="flex-nowrap">
            {items.map((item, index) => (
              <Fragment key={`${item.title}-${index}`}>
                {index < items.length - 1 ? (
                  <>
                    <BreadcrumbItem className="hidden lg:block min-w-0">
                      <BreadcrumbLink render={<Link href={item.link} />} className="truncate max-w-48 text-[#52525B] hover:text-[#1D4ED8]">
                        {item.title}
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator className="hidden lg:block text-[#52525B]">
                      <Slash className="size-3.5" />
                    </BreadcrumbSeparator>
                  </>
                ) : (
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage className="truncate font-bold text-[#18181B]">
                      {item.title}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      {/* Dedicated Admin Navigation Links */}
      <nav aria-label="Admin workspace navigation" className="hidden md:flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-1">
        {adminNavLinks.map((nav) => {
          const Icon = nav.icon;
          return (
            <Link
              key={nav.href}
              href={nav.href}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                nav.active
                  ? "bg-[#18181B] text-white"
                  : "text-[#52525B] hover:text-[#18181B] hover:bg-white"
              }`}
            >
              <Icon className="size-3.5" />
              <span>{nav.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Active Hierarchy Tier & Officer Sign Out */}
      <div className="flex items-center gap-2.5 shrink-0">
        <span
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-mono text-xs font-bold ${tierPillStyle}`}
        >
          {session.levelLabel}
        </span>
        <button
          type="button"
          onClick={handleSignOut}
          aria-label="Sign out of Officer Command"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-bold text-[#B91C1C] transition-colors cursor-pointer"
        >
          <LogOut className="size-3.5" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
}
