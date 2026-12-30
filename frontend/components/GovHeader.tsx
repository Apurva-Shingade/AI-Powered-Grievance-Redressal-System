"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  FileCode2,
  Gauge,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import { useLanguage, type FontScale, type Locale } from "@/components/LanguageContext";
import SoundControl from "@/components/SoundControl";
import { clearAuthSession, useAuthSession } from "@/lib/auth-session";
import { playClick } from "@/lib/sound";

const FONT_BUTTONS: { scale: FontScale; label: string; title: string }[] = [
  { scale: "sm", label: "A-", title: "Decrease text size" },
  { scale: "md", label: "A", title: "Default text size" },
  { scale: "lg", label: "A+", title: "Increase text size" },
];

const LOCALE_OPTIONS: { code: Locale; label: string }[] = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिंदी" },
  { code: "mr", label: "मराठी" },
];

export default function GovHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, fontScale, setFontScale } = useLanguage();
  const session = useAuthSession();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { href: "/", label: "Home", icon: Home, active: pathname === "/" },
    {
      href: "/user/complaint",
      label: "Lodge Grievance",
      icon: FileCode2,
      active: pathname === "/user/complaint",
    },
    {
      href: "/user/dashboard",
      label: "Track Status",
      icon: Gauge,
      active: pathname === "/user/dashboard" || pathname === "/user",
    },
    {
      href: "/admin",
      label: "Officer Dashboard",
      icon: LayoutDashboard,
      active: pathname === "/admin" || pathname === "/admin/dashboard" || pathname === "/admin/map" || pathname === "/admin/analytics",
    },
    {
      href: "/admin/policy-lab",
      label: "Policy Lab (V1–V4)",
      icon: ShieldCheck,
      active: pathname === "/admin/policy-lab",
    },
    {
      href: "/observability",
      label: "Live Traces",
      icon: Activity,
      active: pathname === "/observability",
    },
  ];

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const handleLogout = () => {
    clearAuthSession();
    setMobileOpen(false);
    router.push("/");
  };

  return (
    <header className="w-full shrink-0 border-b border-[#071931] bg-[#FCFBFA]">
      {/* 1. Official 4px Tricolor Accent Strip */}
      <div className="grid h-1 w-full grid-cols-3" aria-hidden="true">
        <div className="bg-[#FF9933]" />
        <div className="bg-[#FFFFFF]" />
        <div className="bg-[#138808]" />
      </div>

      {/* 2. Top Utility Bar (Government of India + Accessibility + Language) */}
      <div className="border-b border-[#E2DED5] bg-[#EFECE6] text-[#1F2937]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-1.5 sm:px-6 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <span className="font-semibold text-[#0B2545]">
              भारत सरकार | Government of India
            </span>
            <span className="hidden sm:inline text-[#9CA3AF]" aria-hidden="true">
              •
            </span>
            <span className="hidden sm:inline font-medium text-[#374151]">
              सत्यमेव जयते
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <a
              href="#main-content"
              className="rounded px-1.5 py-0.5 font-medium text-[#133B6B] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]"
            >
              Skip to Main Content
            </a>

            <span className="h-3.5 w-px bg-[#D1CCC0]" aria-hidden="true" />

            <div
              role="group"
              aria-label="Text size accessibility controls"
              className="inline-flex items-center overflow-hidden rounded border border-[#D1CCC0] bg-[#FCFBFA]"
            >
              {FONT_BUTTONS.map((btn) => {
                const active = fontScale === btn.scale;
                return (
                  <button
                    key={btn.scale}
                    type="button"
                    title={btn.title}
                    aria-label={btn.title}
                    aria-pressed={active}
                    onClick={() => {
                      setFontScale(btn.scale);
                      playClick();
                    }}
                    className={`px-2 py-0.5 font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0B2545] text-white"
                        : "text-[#1F2937] hover:bg-[#EFECE6]"
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Language switcher"
              className="inline-flex items-center overflow-hidden rounded border border-[#D1CCC0] bg-[#FCFBFA]"
            >
              {LOCALE_OPTIONS.map((item) => {
                const active = locale === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setLocale(item.code);
                      playClick();
                    }}
                    className={`px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#0B2545] text-white"
                        : "text-[#1F2937] hover:bg-[#EFECE6]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <span className="hidden sm:inline-block h-3.5 w-px bg-[#D1CCC0]" aria-hidden="true" />

            <SoundControl />
          </div>
        </div>
      </div>

      {/* 3. Main Institutional Masthead */}
      <div className="border-b border-[#E2DED5] bg-[#FCFBFA]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-3 sm:gap-4 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#133B6B]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/emblem-india.svg"
              alt="State Emblem of India with Satyamev Jayate"
              width={56}
              height={64}
              className="h-14 w-12 sm:h-16 sm:w-14 shrink-0 object-contain"
            />
            <div className="min-w-0 space-y-0.5">
              <div className="text-base sm:text-xl font-extrabold tracking-tight text-[#0B2545] leading-snug">
                LokVani — Integrated Grievance Redressal System (IGRS 2.0)
              </div>
              <p className="text-xs sm:text-[13px] font-medium text-[#4B5563]">
                Ministry of Personnel, Public Grievances &amp; Pensions • Government of India (Demo Portal)
              </p>
            </div>
          </Link>

          {/* Subtle Institutional Civic Badges (Digital India & Jan Sunwai style) */}
          <div className="hidden lg:flex items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-2 rounded-lg border border-[#E2DED5] bg-[#F7F5F0] px-3 py-1.5">
              <svg
                viewBox="0 0 28 28"
                className="h-6 w-6 text-[#0B2545] shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="14" cy="14" r="11" stroke="currentColor" strokeWidth="1.8" />
                <circle cx="14" cy="14" r="2.2" fill="#FF9933" />
                <path
                  d="M14 4V8M14 20V24M4 14H8M20 14H24M7 7L10 10M18 18L21 21M21 7L18 10M10 18L7 21"
                  stroke="#138808"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <div className="leading-tight">
                <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[#0B2545]">
                  Digital India
                </span>
                <span className="block font-mono text-[10px] text-[#4B5563]">
                  Power To Empower
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-[#E2DED5] bg-[#F7F5F0] px-3 py-1.5">
              <svg
                viewBox="0 0 28 28"
                className="h-6 w-6 text-[#0B2545] shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <rect x="4" y="6" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="1.8" />
                <path
                  d="M8.5 14.5L12 18L19.5 10.5"
                  stroke="#138808"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="leading-tight">
                <span className="block text-[11px] font-extrabold uppercase tracking-wider text-[#0B2545]">
                  Jan Sunwai SLA
                </span>
                <span className="block font-mono text-[10px] text-[#4B5563]">
                  NIC / GIGW Standard
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Deep Civic Navy Sub-Navigation Bar (#0B2545) */}
      <div className="bg-[#0B2545] text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <nav
            aria-label="Primary Government Portal Navigation"
            className="hidden lg:flex items-center gap-0.5 overflow-x-auto"
          >
            {navLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                    item.active
                      ? "bg-[#133B6B] text-white border-b-2 border-[#FF9933]"
                      : "text-white/90 hover:bg-[#133B6B]/70 hover:text-white border-b-2 border-transparent"
                  }`}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Compact Route Label on Mobile */}
          <span className="lg:hidden py-2.5 text-xs font-bold tracking-wide text-white/95 truncate">
            LOKVANI IGRS 2.0 PORTAL MENU
          </span>

          {/* Right Auth & Mobile Toggle */}
          <div className="flex items-center gap-2 py-1.5 shrink-0">
            {session ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href={session.role === "admin" ? "/admin" : "/user/dashboard"}
                  className="inline-flex items-center gap-1.5 rounded border border-white/25 bg-[#133B6B] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1A4D8C]"
                >
                  <span className="font-mono uppercase text-[#FF9933]">
                    {session.role === "admin" ? "Officer" : "Citizen"}
                  </span>
                  <span className="max-w-28 truncate">{session.name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 rounded border border-[#FCA5A5]/40 bg-[#991B1B]/60 px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B91C1C] cursor-pointer"
                >
                  <LogOut className="size-3.5" />
                  <span>Logout</span>
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-1.5">
                <Link
                  href="/auth/login/user"
                  className="inline-flex items-center gap-1 rounded border border-white/25 bg-[#133B6B] px-2.5 py-1 text-xs font-semibold text-white hover:bg-white hover:text-[#0B2545] transition-colors"
                >
                  <LogIn className="size-3.5" />
                  <span>Citizen Login</span>
                </Link>
                <Link
                  href="/auth/login/admin"
                  className="inline-flex items-center gap-1 rounded border border-[#FF9933]/70 bg-[#FF9933]/15 px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#FF9933] hover:text-[#0B2545] transition-colors"
                >
                  <ShieldCheck className="size-3.5" />
                  <span>Officer Login</span>
                </Link>
                <Link
                  href="/auth/register"
                  className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1 text-xs font-bold text-[#0B2545] hover:bg-[#F7F5F0] transition-colors"
                >
                  <UserPlus className="size-3.5" />
                  <span>Register</span>
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={mobileOpen ? "Close portal menu" : "Open portal menu"}
              aria-expanded={mobileOpen}
              className="lg:hidden inline-flex items-center gap-1.5 rounded border border-white/30 bg-[#133B6B] px-2.5 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
              <span>{mobileOpen ? "Close" : "Menu"}</span>
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Drawer */}
        {mobileOpen && (
          <div className="lg:hidden border-t border-white/15 bg-[#0B2545] px-4 py-3 space-y-2">
            <nav aria-label="Mobile Government Portal Navigation" className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {navLinks.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={`mob-${item.href}`}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    aria-current={item.active ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold ${
                      item.active
                        ? "bg-[#133B6B] text-white border-l-2 border-[#FF9933]"
                        : "bg-white/5 text-white/90 hover:bg-white/10"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <div className="pt-2 border-t border-white/15 flex flex-wrap gap-2">
              {session ? (
                <>
                  <Link
                    href={session.role === "admin" ? "/admin" : "/user/dashboard"}
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center gap-1.5 rounded border border-white/25 bg-[#133B6B] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <span>
                      Signed in: {session.role === "admin" ? "Officer" : "Citizen"} ({session.name})
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 rounded bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <LogOut className="size-3.5" />
                    <span>Logout</span>
                  </button>
                </>
              ) : (
                <>
                  <Link
                    href="/auth/login/user"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center gap-1 rounded border border-white/25 bg-[#133B6B] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Citizen Login
                  </Link>
                  <Link
                    href="/auth/login/admin"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center gap-1 rounded border border-[#FF9933] bg-[#FF9933]/20 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Officer Login
                  </Link>
                  <Link
                    href="/auth/register"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center gap-1 rounded bg-white px-3 py-1.5 text-xs font-bold text-[#0B2545]"
                  >
                    Register
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
