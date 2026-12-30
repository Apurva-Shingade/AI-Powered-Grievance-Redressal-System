"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  LayoutDashboard,
  Map as MapIcon,
  BarChart3,
  FileCode2,
  Home,
  ChevronsUpDown,
  ShieldCheck,
  Crown,
  Building2,
  MapPin,
  LogOut,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearAdminSession, type AdminSession } from "@/lib/admin-auth";

const itemClass =
  "text-[14px] text-[#4B5563] rounded-md hover:bg-white hover:text-[#0B2545] data-active:bg-white data-active:font-bold data-active:text-[#0B2545] data-active:border data-active:border-[#E2DED5] [&>svg]:text-[#4B5563] data-active:[&>svg:first-child]:text-[#133B6B]";

const railPadding = "group-data-[collapsible=icon]:px-1";

export default function AdminSidebar({ session }: { session: AdminSession }) {
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();

  const commandItems = [
    {
      title:
        session.level === "DISTRICT"
          ? "Apex Command Queue"
          : session.level === "TAHSIL"
          ? "Tahsil Dispatch Queue"
          : "Assigned Checklist",
      url: "/admin",
      tab: "queue",
      icon: LayoutDashboard,
    },
    {
      title: "Policy Lab (V1–V4)",
      url: "/admin/policy-lab",
      tab: "live-policy",
      icon: FileCode2,
    },
    { title: "Spatial Hotspot Map", url: "/admin/map", tab: "map", icon: MapIcon },
    ...(session.level !== "LOCAL_BODY"
      ? [{ title: "Demand Forecasting", url: "/admin/analytics", tab: "analytics", icon: BarChart3 }]
      : []),
  ];

  const TierIcon =
    session.level === "DISTRICT" ? Crown : session.level === "TAHSIL" ? MapPin : Building2;

  const tierIconClass =
    session.level === "DISTRICT"
      ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
      : session.level === "TAHSIL"
      ? "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]"
      : "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]";

  const handleSwitchOrLogout = () => {
    clearAdminSession();
    setOpenMobile(false);
    router.push("/auth/login/admin");
  };

  return (
    <Sidebar collapsible="icon" variant="inset" className="bg-[#EFECE6]">
      <SidebarHeader className={railPadding}>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={<Link href="/admin" />}
              tooltip={`LokVani AI · ${session.bodyName}`}
              className="rounded-md"
            >
              <div className="flex aspect-square size-9 items-center justify-center rounded-md bg-[#0B2545] text-white font-mono text-sm font-bold shrink-0">
                L
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate text-base font-extrabold text-[#0B2545]">
                  LokVani IGRS
                </span>
                <span className="truncate font-mono text-[11px] font-bold uppercase tracking-wider text-[#133B6B]">
                  {session.levelLabel}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup className={railPadding}>
          <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none font-mono text-[11px] font-bold uppercase tracking-wider text-[#52525B]">
            Admin Command
          </SidebarGroupLabel>
          <SidebarMenu className="gap-1">
            {commandItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.url === "/admin"
                  ? pathname === "/admin" ||
                    pathname === "/admin/dashboard" ||
                    pathname.startsWith("/admin/grievances/")
                  : pathname === item.url;
              return (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton
                    render={<Link href={item.url} aria-current={active ? "page" : undefined} />}
                    tooltip={item.title}
                    isActive={active}
                    className={itemClass}
                    onClick={() => {
                      setOpenMobile(false);
                      window.dispatchEvent(
                        new CustomEvent("lokvani:admin-nav-tab", { detail: { tab: item.tab } })
                      );
                    }}
                  >
                    <Icon />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup className={railPadding}>
          <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none font-mono text-[11px] font-bold uppercase tracking-wider text-[#52525B]">
            System
          </SidebarGroupLabel>
          <SidebarMenu className="gap-1">
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href="/observability" aria-current={pathname === "/observability" ? "page" : undefined} />}
                tooltip="Live Agentic Traces"
                isActive={pathname === "/observability"}
                className={itemClass}
                onClick={() => setOpenMobile(false)}
              >
                <Activity />
                <span>Agentic Traces</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href="/" aria-current={pathname === "/" ? "page" : undefined} />}
                tooltip="Public Overview"
                isActive={pathname === "/"}
                className={itemClass}
                onClick={() => setOpenMobile(false)}
              >
                <Home />
                <span>Public Overview</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                onClick={handleSwitchOrLogout}
                tooltip="Switch Admin Body"
                className={itemClass}
              >
                <LogOut />
                <span>Switch Authority Body</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className={railPadding}>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    className="rounded-md data-open:bg-white cursor-pointer"
                  />
                }
              >
                <div
                  className={`flex aspect-square size-8 items-center justify-center rounded-md border shrink-0 ${tierIconClass}`}
                >
                  <TierIcon className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-xs leading-tight">
                  <span className="truncate text-sm font-bold text-[#18181B]">
                    {session.bodyName}
                  </span>
                  <span className="truncate font-mono text-xs text-[#52525B]">
                    @{session.username}
                  </span>
                </div>
                <ChevronsUpDown className="ml-auto size-4 text-[#52525B]" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-72 rounded-lg" side="right" align="end" sideOffset={8}>
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex items-start gap-2.5 text-sm">
                      <ShieldCheck className="size-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-[#18181B] truncate">{session.bodyName}</p>
                        <p className="text-xs text-[#52525B] truncate">{session.roleTitle}</p>
                        <p className="font-mono text-xs text-[#1D4ED8] truncate mt-0.5">
                          {session.levelLabel} • @{session.username}
                        </p>
                      </div>
                    </div>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleSwitchOrLogout}
                  className="cursor-pointer text-[#B91C1C]"
                >
                  Sign Out / Switch Officer Account
                </DropdownMenuItem>
                <DropdownMenuItem
                  render={<Link href="/" />}
                  className="cursor-pointer"
                >
                  Return to Public Overview
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
