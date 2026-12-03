"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Map as MapIcon,
  BarChart3,
  Home,
  Users,
  ChevronsUpDown,
  ShieldCheck,
  Crown,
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
  "text-slate-600 rounded-xl hover:bg-indigo-50/80 hover:text-indigo-700 data-active:bg-white data-active:font-semibold data-active:text-indigo-700 data-active:border data-active:border-indigo-200/80 data-active:shadow-2xs [&>svg]:text-slate-500 data-active:[&>svg:first-child]:text-indigo-600";

const railPadding = "group-data-[collapsible=icon]:px-1";

const COMMAND_ITEMS = [
  { title: "Authority Command", url: "/admin", icon: LayoutDashboard },
  { title: "Spatial Hotspot Map", url: "/admin/map", icon: MapIcon },
  { title: "Demand Forecasting", url: "/admin/analytics", icon: BarChart3 },
];

const PORTAL_ITEMS = [
  { title: "Citizen Portal", url: "/user", icon: Users },
  { title: "Public Landing", url: "/", icon: Home },
];

export default function AdminSidebar({ session }: { session: AdminSession | null }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon" variant="inset" className="bg-white/80 backdrop-blur-xl border-r border-slate-200/80">
      <SidebarHeader className={railPadding}>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={<Link href="/admin" />}
              tooltip="SamadhanAI Officer Command"
              className="rounded-xl"
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white font-mono text-xs font-bold shrink-0 shadow-xs">
                S
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-extrabold bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent">
                  SamadhanAI
                </span>
                <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  District Authority
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="overflow-x-hidden">
        <SidebarGroup className={railPadding}>
          <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Command Views
          </SidebarGroupLabel>
          <SidebarMenu className="gap-1">
            {COMMAND_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.url === "/admin"
                  ? pathname === "/admin" || pathname === "/admin/dashboard"
                  : pathname === item.url;
              return (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton
                    render={<Link href={item.url} aria-current={active ? "page" : undefined} />}
                    tooltip={item.title}
                    isActive={active}
                    className={itemClass}
                    onClick={() => setOpenMobile(false)}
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
          <SidebarGroupLabel className="group-data-[collapsible=icon]:pointer-events-none font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Navigation
          </SidebarGroupLabel>
          <SidebarMenu className="gap-1">
            {PORTAL_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.url;
              return (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton
                    render={<Link href={item.url} aria-current={active ? "page" : undefined} />}
                    tooltip={item.title}
                    isActive={active}
                    className={itemClass}
                    onClick={() => setOpenMobile(false)}
                  >
                    <Icon />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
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
                    className="rounded-xl data-open:bg-indigo-50"
                    tooltip={session?.subject ?? "District Collector"}
                  />
                }
              >
                <div className="flex aspect-square size-8 items-center justify-center rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono text-xs font-bold shrink-0">
                  <Crown className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-xs leading-tight">
                  <span className="truncate font-bold text-slate-900">
                    District Collector
                  </span>
                  <span className="truncate font-mono text-[11px] text-slate-500">
                    Rank #1 Apex Access
                  </span>
                </div>
                <ChevronsUpDown className="ml-auto size-4 text-slate-400" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-60 rounded-xl" side="right" align="end" sideOffset={8}>
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex items-center gap-2 text-xs">
                      <ShieldCheck className="size-4 text-indigo-600" />
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate">
                          District Authority (Rank #1)
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 truncate">
                          {session?.subject ?? "collector.apex@district.gov.in"}
                        </p>
                      </div>
                    </div>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  render={<Link href="/user" />}
                  className="cursor-pointer"
                >
                  Switch to Citizen Portal
                </DropdownMenuItem>
                <DropdownMenuItem
                  render={<Link href="/" />}
                  onClick={() => clearAdminSession()}
                  className="cursor-pointer text-rose-700"
                >
                  Return to Landing Page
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
