"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Gauge,
  NotePencil,
  Pulse,
  ShieldCheck,
  SignIn,
  SignOut,
  UserPlus,
} from "@phosphor-icons/react";
import { Link000 } from "@/components/ui/skiper-ui/skiper40";
import { useLanguage, type Locale } from "@/components/LanguageContext";
import { clearAuthSession, useAuthSession } from "@/lib/auth-session";

const LOCALES: { code: Locale; label: string }[] = [
  { code: "en", label: "EN" },
  { code: "hi", label: "हिंदी" },
  { code: "mr", label: "मराठी" },
];

export default function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useLanguage();
  const session = useAuthSession();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { href: "/", label: "Overview", active: pathname === "/" },
    {
      href: "/user/complaint",
      label: t.fileComplaint,
      active: pathname === "/user/complaint",
      icon: NotePencil,
    },
    {
      href: "/user/dashboard",
      label: "Citizen Dashboard",
      active: pathname === "/user/dashboard" || pathname === "/user",
      icon: Gauge,
    },
    {
      href: "/observability",
      label: "Traces",
      active: pathname === "/observability",
      icon: Pulse,
    },
  ];

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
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
    <>
      <header className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-6xl rounded-2xl border border-[#E4E4E7] bg-white/90 backdrop-blur-md px-3 sm:px-4 py-2">
        <div className="flex items-center justify-between gap-2 sm:gap-4">
          {/* Institutional Brand Mark (nested radius: 16 - 8 = 8px) */}
          <Link
            href="/"
            className="flex items-center gap-2 sm:gap-3 text-[#18181B] hover:opacity-85 transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded-lg shrink-0"
          >
            <span className="inline-flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg bg-[#18181B] text-white font-mono title-3 shrink-0">
              L
            </span>
            <span className="flex items-baseline gap-2">
              <span className="text-base sm:text-xl font-semibold tracking-tight leading-7 text-[#18181B]">{t.portalName}</span>
              <span className="hidden lg:inline caption-4 font-mono uppercase text-[#52525B]">
                Civic Desk
              </span>
            </span>
          </Link>

          {/* Consistent Navigation Links for Citizen and Admin */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-5">
            {navLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link000
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 py-1 title-4 transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded whitespace-nowrap ${
                    item.active
                      ? "text-[#1D4ED8] font-semibold"
                      : "text-[#52525B] hover:text-[#18181B]"
                  }`}
                >
                  {Icon && <Icon size={16} weight="regular" />}
                  <span>{item.label}</span>
                </Link000>
              );
            })}
          </nav>

          {/* Right Controls: Language Switcher + Login / Sign Up or Active Session */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Select language"
              className="inline-flex rounded-lg border border-[#D4D4D8] bg-[#F4F4F5] p-0.5 gap-0.5"
            >
              {LOCALES.map((item) => {
                const active = locale === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setLocale(item.code)}
                    aria-pressed={active}
                    className={`px-2 py-1.5 rounded-md caption-4 font-mono transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                      active
                        ? "bg-[#18181B] text-white"
                        : "text-[#52525B] hover:bg-white hover:text-[#18181B]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {session ? (
              <div className="hidden md:flex items-center gap-2">
                <Link
                  href={session.role === "admin" ? "/admin" : "/user/dashboard"}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] caption-3 text-[#18181B]"
                >
                  <span className="font-mono uppercase text-[#1D4ED8]">
                    {session.role === "admin" ? "Officer" : "Citizen"}
                  </span>
                  <span className="max-w-24 truncate">{session.name}</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] button-sm text-[#B91C1C] transition-colors cursor-pointer"
                >
                  <SignOut size={15} weight="regular" />
                  <span className="hidden lg:inline">{t.logout}</span>
                </button>
              </div>
            ) : (
              <div className="hidden md:flex items-center gap-2">
                <Link
                  href="/auth/login/user"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] button-sm text-[#18181B] transition-colors"
                >
                  <SignIn size={15} weight="regular" />
                  <span>Citizen Login</span>
                </Link>
                <Link
                  href="/auth/register"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] button-sm text-white transition-colors"
                >
                  <UserPlus size={15} weight="regular" />
                  <span>Sign up</span>
                </Link>
                <Link
                  href="/auth/login/admin"
                  title="Administrative Officer Sign In"
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] button-sm text-[#1D4ED8] transition-colors"
                >
                  <ShieldCheck size={15} weight="regular" />
                  <span className="hidden lg:inline">Officer Login</span>
                </Link>
              </div>
            )}

            {/* Animated 2-Line Menu Toggle (44x44 touch target) */}
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileOpen}
              className="md:hidden inline-flex flex-col items-center justify-center gap-1.5 h-11 w-11 rounded-lg border border-[#D4D4D8] bg-white text-[#18181B] cursor-pointer transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <span
                className={`block h-0.5 w-5 bg-[#18181B] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mobileOpen ? "translate-y-[4px] rotate-45" : ""
                }`}
              />
              <span
                className={`block h-0.5 w-5 bg-[#18181B] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mobileOpen ? "-translate-y-[4px] -rotate-45" : ""
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Full-Height Mobile Overlay Menu Panel with Staggered Rising Links */}
      <div
        aria-hidden={!mobileOpen}
        className={`fixed inset-0 z-40 md:hidden bg-[#FAFAFA]/95 backdrop-blur-md transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] flex flex-col justify-between px-6 pt-28 pb-10 ${
          mobileOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      >
        <nav aria-label="Mobile navigation" className="flex flex-col gap-3">
          {navLinks.map((item, idx) => {
            const delayMs = Math.min(idx * 60, 400);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                aria-current={item.active ? "page" : undefined}
                style={{
                  transitionDelay: mobileOpen ? `${delayMs}ms` : "0ms",
                }}
                className={`min-h-11 px-4 py-3 rounded-xl border title-1 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:translate-y-0 ${
                  mobileOpen ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
                } ${
                  item.active
                    ? "bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]"
                    : "bg-white border-[#E4E4E7] text-[#18181B]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex flex-col gap-3">
          {session ? (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] button-md"
            >
              <SignOut size={16} weight="regular" />
              <span>
                Sign out ({session.name})
              </span>
            </button>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-3">
                <Link
                  href="/auth/login/user"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex items-center justify-center min-h-11 px-3 py-2 rounded-lg border border-[#D4D4D8] bg-white text-[#18181B] button-md"
                >
                  Citizen Login
                </Link>
                <Link
                  href="/auth/register"
                  onClick={() => setMobileOpen(false)}
                  className="inline-flex items-center justify-center min-h-11 px-3 py-2 rounded-lg bg-[#18181B] text-white button-md"
                >
                  Sign up
                </Link>
              </div>
              <Link
                href="/auth/login/admin"
                onClick={() => setMobileOpen(false)}
                className="inline-flex items-center justify-center gap-2 min-h-11 px-3 py-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] button-md"
              >
                <ShieldCheck size={16} weight="regular" />
                <span>Administrative Officer Login</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
