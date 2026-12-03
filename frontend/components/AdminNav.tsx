"use client";

import { usePathname, useRouter } from "next/navigation";
import { LayoutDashboard, BarChart3, Map as MapIcon, LogOut, ShieldCheck } from "lucide-react";
import { Link000, Link001 } from "@/components/ui/skiper-ui/skiper40";
import { Button } from "@/components/ui/button";

export default function AdminNav() {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    router.push("/");
  };

  const navItems = [
    { href: "/admin/dashboard", label: "Officer Queue", icon: LayoutDashboard },
    { href: "/admin/analytics", label: "AI Forecast & Trends", icon: BarChart3 },
    { href: "/admin/map", label: "GIS Hotspot Map", icon: MapIcon },
  ];

  return (
    <nav className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 flex flex-wrap justify-between items-center gap-4 sticky top-0 z-40">
      <div className="flex items-center gap-3">
        <div className="bg-gradient-to-br from-blue-600 to-teal-600 p-2 rounded-xl text-white shadow-xs">
          <ShieldCheck size={20} />
        </div>
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight">
            SamadhanAI Officer Portal
          </h1>
          <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
            <Link000 href="/">Citizen Home</Link000>
            <Link001 href="http://127.0.0.1:8000/docs">API Docs</Link001>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link000
                key={item.href}
                href={item.href}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium flex items-center gap-1.5 transition ${
                  active
                    ? "bg-white dark:bg-slate-900 text-blue-600 dark:text-cyan-400 shadow-xs font-semibold"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Icon size={15} />
                <span className="hidden sm:inline">{item.label}</span>
              </Link000>
            );
          })}
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={handleLogout}
          aria-label="Logout"
          title="Logout"
          className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-full cursor-pointer"
        >
          <LogOut size={18} />
        </Button>
      </div>
    </nav>
  );
}
