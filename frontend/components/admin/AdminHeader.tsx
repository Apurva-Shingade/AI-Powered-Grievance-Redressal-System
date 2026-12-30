"use client";

import { Fragment } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  FileCode2,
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
  "/admin/policy-lab": "Policy Lab (V1–V4)",
  "/admin/map": "Spatial Hotspot Map",
  "/admin/analytics": "Demand Forecasting",
};

function notifyAdminTabSelection(tab?: string) {
  if (!tab || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("lokvani:admin-nav-tab", { detail: { tab } }));
}

export default function AdminHeader({ session }: { session: AdminSession }) {
  const pathname = usePathname();
  const router = useRouter();
  const { open, openMobile, isMobile, toggleSidebar } = useSidebar();
  const sidebarOpen = isMobile ? openMobile : open;

  const isGrievanceDetail = pathname.startsWith("/admin/grievances/");
  const grievanceSlug = isGrievanceDetail
    ? (() => {
        const raw = pathname.slice("/admin/grievances/".length).split("/")[0] || "";
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      })()
    : "";

  const currentPage = isGrievanceDetail
    ? grievanceSlug
      ? `${grievanceSlug} · Checklist & Map`
      : "Checklist & Map"
    : PAGE_LABELS[pathname] ?? "Command Queue";
  const items = isGrievanceDetail
    ? [
        { title: session.bodyName, link: "/admin" },
        { title: "Command Queue", link: "/admin" },
        { title: currentPage, link: pathname },
      ]
    : [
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
    {
      href: "/admin",
      label: "Command Queue",
      tab: "queue",
      icon: LayoutDashboard,
      active:
        pathname === "/admin" || pathname === "/admin/dashboard" || isGrievanceDetail,
    },
    {
      href: "/admin/policy-lab",
      label: "Policy Lab (V1–V4)",
      tab: "live-policy",
      icon: FileCode2,
      active: pathname === "/admin/policy-lab",
    },
    {
      href: "/admin/map",
      label: "Spatial Map",
      tab: "map",
      icon: MapIcon,
      active: pathname === "/admin/map",
    },
    ...(session.level !== "LOCAL_BODY"
      ? [
          {
            href: "/admin/analytics",
            label: "Forecasts",
            tab: "analytics",
            icon: BarChart3,
            active: pathname === "/admin/analytics",
          },
        ]
      : []),
    {
      href: "/observability",
      label: "Traces",
      tab: undefined,
      icon: Activity,
      active: pathname === "/observability",
    },
  ];

  const handleSignOut = () => {
    clearAdminSession();
    router.push("/auth/login/admin");
  };

  return (
    <header className="shrink-0 border-b border-[#E2DED5] bg-[#FCFBFA]">
      <div className="flex h-14 sm:h-16 items-center justify-between gap-3 px-4 md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[#4B5563] hover:bg-[#EFECE6] hover:text-[#0B2545] -ml-1 cursor-pointer shrink-0"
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
                        <BreadcrumbLink
                          render={<Link href={item.link} onClick={() => notifyAdminTabSelection("queue")} />}
                          className="truncate max-w-44 text-[#4B5563] hover:text-[#133B6B]"
                        >
                          {item.title}
                        </BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator className="hidden lg:block text-[#4B5563]">
                        <Slash className="size-3.5" />
                      </BreadcrumbSeparator>
                    </>
                  ) : (
                    <BreadcrumbItem className="min-w-0">
                      <BreadcrumbPage className="truncate font-bold text-[#0B2545]">
                        {item.title}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  )}
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        {/* Dedicated Desktop Admin Navigation Bar */}
        <nav
          aria-label="Admin workspace navigation"
          className="hidden xl:flex items-center gap-1 rounded-lg border border-[#E2DED5] bg-[#EFECE6] p-1 shrink-0"
        >
          {adminNavLinks.map((nav) => {
            const Icon = nav.icon;
            return (
              <Link
                key={nav.href}
                href={nav.href}
                onClick={() => notifyAdminTabSelection(nav.tab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                  nav.active
                    ? "bg-[#0B2545] text-white"
                    : "text-[#4B5563] hover:text-[#0B2545] hover:bg-white"
                }`}
              >
                <Icon className="size-3.5 shrink-0" />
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
      </div>

      {/* Responsive Tablet & Mobile Admin Navigation Strip (Never Hidden) */}
      <nav
        aria-label="Admin mobile and tablet workspace navigation"
        className="flex xl:hidden flex-wrap items-center gap-1.5 border-t border-[#E2DED5] bg-[#F7F5F0] px-4 py-2 max-w-full"
      >
        {adminNavLinks.map((nav) => {
          const Icon = nav.icon;
          return (
            <Link
              key={`compact-${nav.href}`}
              href={nav.href}
              onClick={() => notifyAdminTabSelection(nav.tab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                nav.active
                  ? "bg-[#0B2545] border-[#0B2545] text-white"
                  : "bg-white border-[#E2DED5] text-[#4B5563] hover:text-[#0B2545]"
              }`}
            >
              <Icon className="size-3.5 shrink-0" />
              <span>{nav.label}</span>
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
