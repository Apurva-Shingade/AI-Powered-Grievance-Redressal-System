"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Menu, ShieldCheck, UserCheck, X } from "lucide-react";
import { useLanguage, type Locale } from "@/components/LanguageContext";

const LOCALES: { code: Locale; label: string }[] = [
  { code: "en", label: "EN" },
  { code: "hi", label: "हिंदी" },
  { code: "mr", label: "मराठी" },
];

export default function Navbar() {
  const pathname = usePathname();
  const { locale, setLocale, t } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { href: "/", label: "Overview", active: pathname === "/" },
    {
      href: "/user",
      label: t.citizenPortal,
      active: pathname?.startsWith("/user"),
      icon: UserCheck,
    },
    {
      href: "/admin",
      label: "Officer Command",
      active: pathname?.startsWith("/admin"),
      icon: ShieldCheck,
    },
  ];

  return (
    <header className="sticky top-0 left-0 w-full z-50 bg-white/80 backdrop-blur-xl border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
        {/* Gradient Brand Mark */}
        <Link
          href="/"
          className="flex items-center gap-3 text-slate-900 hover:opacity-90 transition-opacity"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-cyan-500 text-white font-mono text-xs font-bold shadow-sm shadow-indigo-500/25">
            S
          </span>
          <span className="flex items-baseline gap-2">
            <span className="text-lg font-extrabold tracking-tight bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 bg-clip-text text-transparent">
              {t.portalName}
            </span>
            <span className="hidden sm:inline font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              / CIVIC AI
            </span>
          </span>
        </Link>

        {/* Active Route Pills */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-1.5 rounded-full bg-slate-100/80 border border-slate-200/80 p-1"
        >
          {navLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                  item.active
                    ? "bg-white text-indigo-700 shadow-xs border border-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {Icon && <Icon size={13} />}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Language Toggle & Portal Quick Action */}
        <div className="flex items-center gap-2.5">
          <div
            role="group"
            aria-label="Select language"
            className="inline-flex rounded-xl border border-slate-200/80 bg-slate-50/90 p-0.5"
          >
            {LOCALES.map((item) => {
              const active = locale === item.code;
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => setLocale(item.code)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition-all cursor-pointer ${
                    active
                      ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <Link
            href="/user"
            className="hidden sm:inline-flex items-center justify-center h-8 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white transition-colors"
          >
            File Complaint
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            className="md:hidden inline-flex items-center justify-center h-8 w-8 rounded-xl border border-slate-200 bg-white text-slate-800"
          >
            {mobileOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200/80 bg-white/95 backdrop-blur-xl px-4 py-3 flex flex-col gap-1.5">
          {navLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`px-3 py-2 rounded-xl text-sm font-semibold ${
                item.active
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </div>
      )}
    </header>
  );
}
