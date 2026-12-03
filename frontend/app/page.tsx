"use client";

import { useRef } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { motion, useScroll, useSpring, useTransform } from "framer-motion";
import ReactLenis, { useLenis } from "lenis/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import {
  ArrowRight,
  ArrowUpRight,
  Clock,
  Globe2,
  MapPin,
  Mic,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Building2,
  CheckCircle2,
} from "lucide-react";

import Navbar from "@/components/Navbar";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import GradientText from "@/components/GradientText";
import RotatingText from "@/components/RotatingText";
import CountUp from "@/components/CountUp";
import ScrollStack, { ScrollStackItem } from "@/components/ScrollStack";
import ScrollReveal from "@/components/ScrollReveal";
import ScrollFloat from "@/components/ScrollFloat";
import AnimatedContent from "@/components/AnimatedContent";
import FadeContent from "@/components/FadeContent";
import SpotlightCard from "@/components/SpotlightCard";
import ClickSpark from "@/components/ClickSpark";
import { Link000, Link001, Link003 } from "@/components/ui/skiper-ui/skiper40";
import { useLanguage } from "@/components/LanguageContext";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

/**
 * Keeps GSAP ScrollTrigger synchronized with Lenis inertial frames.
 */
function LenisScrollTriggerBridge() {
  useLenis(() => {
    ScrollTrigger.update();
  });
  return null;
}

export default function HomePage() {
  const router = useRouter();
  const { t } = useLanguage();
  const heroRef = useRef<HTMLElement>(null);

  // Global document scroll progress -> 3px liquid gradient bar beneath navbar
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 160,
    damping: 28,
    restDelta: 0.001,
  });

  // Hero scroll-linked parallax
  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const bgParallaxY = useTransform(heroProgress, [0, 1], ["0%", "28%"]);
  const orbParallaxY = useTransform(heroProgress, [0, 1], ["0%", "42%"]);
  const heroTextY = useTransform(heroProgress, [0, 1], ["0%", "-10%"]);
  const heroOpacity = useTransform(heroProgress, [0, 0.85], [1, 0.25]);

  const handleCitizenPortal = () => {
    router.push("/user");
  };

  const handleOfficerPortal = () => {
    router.push("/admin");
  };

  const triageStages = [
    {
      step: "01",
      tag: "Multilingual Intake",
      title: "Speak or Type in English, हिंदी, or मराठी",
      description:
        "Citizens describe neighborhood issues in plain everyday language or dictate via microphone—no department codes, legal terminology, or multi-page paper forms.",
      badge: "Voice + Text • Zero Jargon",
      accent: "from-indigo-600 to-violet-600",
      pillBg: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
      icon: Mic,
      highlights: [
        "Automatic EN / HI / MR language detection",
        "Structured summary card before ticket creation",
        "Instant ward & street mention extraction",
      ],
    },
    {
      step: "02",
      tag: "LangGraph Policy & Geo Check",
      title: "Automated Policy Guardrails & Spatial Geocoding",
      description:
        "Our multi-node LangGraph workflow classifies severity, enforces sensitive-case officer gates (HUMAN_REVIEW), and pins coordinates to street clusters.",
      badge: "Policy Verified • Geo-Tagged",
      accent: "from-violet-600 to-cyan-600",
      pillBg: "bg-violet-50 text-violet-700 border-violet-200/80",
      icon: ShieldCheck,
      highlights: [
        "Confidence-scored department policy matching",
        "DBSCAN 1.1 km municipal hotspot detection",
        "Pre-submission citizen confirmation preview",
      ],
    },
    {
      step: "03",
      tag: "Auto-Routing & SLA Tracking",
      title: "Live Department Dispatch & Public SLA Countdown",
      description:
        "Verified tickets route straight into the right municipal queue with a generated field action plan, officer status transitions, and live timeline tracking.",
      badge: "24h First-Response SLA",
      accent: "from-emerald-600 to-teal-600",
      pillBg: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
      icon: Clock,
      highlights: [
        "Real-time Pending -> In Progress -> Resolved feed",
        "AI-generated officer inspection checklist",
        "7-day ward demand forecasting telemetry",
      ],
    },
  ];

  const impactMetrics = [
    { value: 24, suffix: "h", label: "First-Response SLA", sub: "Automated escalation alerts" },
    { value: 3, suffix: "", label: "Civic Languages", sub: "English, हिंदी & मराठी" },
    { value: 30, suffix: "+", label: "Department Routes", sub: "Water, Roads, Power & Sanitation" },
    { value: 98, suffix: "%", label: "Pre-Submit Clarity", sub: "Structured AI draft verification" },
  ];

  const resolvedShowcase = [
    {
      id: "GRV-1042",
      dept: "Roads & Drainage",
      title: "Storm-water clearance & monsoon barricade audit completed",
      status: "Resolved • 24h",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      img: "/pexels-dibakar-roy-2432543-26202097.jpg",
    },
    {
      id: "GRV-1039",
      dept: "Water & Pollution",
      title: "Untreated effluent discharge pipe sealed after citizen geo-report",
      status: "Resolved • 24h",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      img: "/pexels-tomfisk-5526877.jpg",
    },
    {
      id: "GRV-1035",
      dept: "Streetlights",
      title: "Shattered street lamp pole & underground wiring replaced",
      status: "Resolved • 18h",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      img: "/pexels-francesco-ungaro-9953451.jpg",
    },
    {
      id: "GRV-1031",
      dept: "Public Works",
      title: "Municipal public utility interior tiling & plumbing restoration",
      status: "In Progress",
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      img: "/pexels-ehma-17537653.jpg",
    },
    {
      id: "GRV-1028",
      dept: "Air & Emissions",
      title: "Riverside stack particulate audit ordered near residential ward",
      status: "In Progress",
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      img: "/pexels-tieugiang007-35298887.jpg",
    },
    {
      id: "GRV-1024",
      dept: "Urban Transit",
      title: "Waterfront pedestrian bottleneck barriers & marshals scheduled",
      status: "Resolved • 48h",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      img: "/pexels-sametcolakoglu-12894972.jpg",
    },
    {
      id: "GRV-1019",
      dept: "Workplace Conduct",
      title: "Sensitive complaint locked under HUMAN_REVIEW officer gate",
      status: "Human Review",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      img: "/pexels-yankrukov-7640418.jpg",
    },
    {
      id: "GRV-1014",
      dept: "Vigilance & Audit",
      title: "Identity-protected financial irregularity routed to vigilance board",
      status: "Human Review",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      img: "/pexels-mart-production-7231804.jpg",
    },
  ];

  return (
    <ReactLenis root options={{ lerp: 0.08, smoothWheel: true, wheelMultiplier: 0.95 }}>
      <LenisScrollTriggerBridge />

      <div
        className="relative min-h-screen bg-[#F8FAFC] text-slate-900 overflow-x-clip"
        style={{ fontFamily: "var(--font-jakarta), ui-sans-serif, system-ui, sans-serif" }}
      >
        <Navbar />

        {/* Fixed 3px Top Liquid Scroll Progress Bar beneath Navbar */}
        <motion.div
          aria-hidden="true"
          style={{ scaleX }}
          className="fixed top-16 left-0 right-0 z-40 h-[3px] origin-left bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-500 shadow-[0_1px_8px_rgba(79,70,229,0.35)] will-change-transform"
        />

        {/* Ambient Light-Mode Radial Mesh Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#F8FAFC]"
        >
          <div className="absolute -top-32 -left-24 h-[520px] w-[520px] rounded-full bg-indigo-100/70 blur-3xl" />
          <div className="absolute top-24 right-[-10%] h-[460px] w-[460px] rounded-full bg-violet-100/60 blur-3xl" />
          <div className="absolute bottom-[-12%] left-[25%] h-[480px] w-[480px] rounded-full bg-emerald-100/50 blur-3xl" />
        </div>

        {/* SECTION 1: PARALLAX HERO */}
        <section
          ref={heroRef}
          className="relative min-h-[calc(100vh-4rem)] flex items-center border-b border-slate-200/80 overflow-hidden"
        >
          <motion.div
            aria-hidden="true"
            style={{ y: bgParallaxY }}
            className="pointer-events-none absolute inset-0 opacity-60 will-change-transform"
          >
            <DotGrid
              dotSize={4}
              gap={24}
              baseColor="#CBD5E1"
              activeColor="#4F46E5"
              proximity={130}
              strength={0.65}
              opacity={0.7}
              fade={0.55}
              mouseInteraction
              clickShock={false}
            />
          </motion.div>

          <motion.div
            aria-hidden="true"
            style={{ y: orbParallaxY }}
            className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
          >
            <div className="absolute top-12 left-[12%] h-72 w-72 rounded-full bg-gradient-to-br from-indigo-200/45 to-violet-200/35 blur-3xl" />
            <div className="absolute bottom-8 right-[10%] h-80 w-80 rounded-full bg-gradient-to-tr from-cyan-200/40 to-emerald-200/40 blur-3xl" />
          </motion.div>

          <motion.div
            style={{ y: heroTextY, opacity: heroOpacity }}
            className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center will-change-transform"
          >
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/85 backdrop-blur-md border border-indigo-200/80 shadow-xs text-xs font-semibold text-indigo-700">
                <Sparkles size={14} className="text-violet-600" />
                <span>{t.heroBadge}</span>
              </div>

              <div className="space-y-2">
                <SplitText
                  text={t.heroTitle}
                  tag="h1"
                  trigger="load"
                  splitType="words"
                  effect="rise"
                  delay={25}
                  duration={0.55}
                  textAlign="left"
                  className="text-4xl sm:text-5xl lg:text-[56px] font-extrabold tracking-tight leading-[1.08] text-slate-900"
                />
                <div className="flex flex-wrap items-center gap-2 text-base sm:text-lg font-bold tracking-tight">
                  <GradientText
                    colors={["#4F46E5", "#7C3AED", "#0891B2", "#10B981"]}
                    animationSpeed={6}
                    direction="horizontal"
                  >
                    Instant AI triage to
                  </GradientText>
                  <RotatingText
                    texts={[
                      "District Authority (Rank #1)",
                      "Government Health Directorate",
                      "Fire & Emergency Services",
                      "Municipal Water Board",
                      "PWD & Grid Maintenance",
                    ]}
                    effect="slide"
                    rotationInterval={2400}
                    highlight
                    highlightColor="#EEF2FF"
                    mainClassName="text-indigo-700 font-bold rounded-lg border border-indigo-200/80 text-sm sm:text-base"
                  />
                </div>
              </div>

              <p className="max-w-xl text-base sm:text-lg text-slate-600 leading-relaxed">
                {t.heroSubtitle}
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-3.5">
                <ClickSpark
                  sparkColor={["#4F46E5", "#7C3AED", "#06B6D4"]}
                  sparkCount={10}
                  sparkRadius={26}
                >
                  <button
                    type="button"
                    onClick={handleCitizenPortal}
                    className="inline-flex items-center gap-2.5 h-12 px-6 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 hover:brightness-105 text-white text-sm font-semibold shadow-md shadow-indigo-500/20 transition-all cursor-pointer"
                  >
                    <span>{t.heroPrimaryCta}</span>
                    <ArrowRight size={16} />
                  </button>
                </ClickSpark>

                <button
                  type="button"
                  onClick={handleOfficerPortal}
                  className="inline-flex items-center gap-2 h-12 px-5 rounded-xl bg-white/85 backdrop-blur-md border border-slate-200/90 hover:border-indigo-300 hover:bg-white text-sm font-semibold text-slate-800 shadow-xs transition-all cursor-pointer"
                >
                  <span>{t.adminLogin}</span>
                  <ArrowUpRight size={15} className="text-indigo-600" />
                </button>

                <Link000
                  href="/user/complaint"
                  className="ml-1 text-sm font-semibold text-indigo-700 hover:text-violet-700"
                >
                  {t.directFormLink}
                </Link000>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-2xl bg-white/80 backdrop-blur-xl border border-slate-200/80 shadow-xl shadow-slate-900/5 overflow-hidden">
                <div className="relative aspect-[4/3] w-full bg-slate-100">
                  <Image
                    src="/pexels-dibakar-roy-2432543-26202097.jpg"
                    alt="Waterlogged municipal roadway and drainage infrastructure"
                    fill
                    priority
                    className="object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-slate-950/15 to-transparent" />
                  <div className="absolute bottom-3.5 left-4 right-4 flex items-center justify-between gap-3 text-white">
                    <div>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-cyan-200">
                        <MapPin size={12} />
                        Ward 14 · Drainage & Roads
                      </span>
                      <p className="text-sm font-semibold leading-snug mt-0.5">
                        Storm-water clearance dispatched
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-300/40 text-emerald-100 backdrop-blur-md">
                      GRV-1042
                    </span>
                  </div>
                </div>

                <div className="p-4 sm:p-5 grid grid-cols-3 gap-3 bg-white/70 text-center">
                  <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 p-2.5">
                    <div className="text-xs font-medium text-slate-500">Confidence</div>
                    <div className="font-mono text-sm font-bold text-indigo-700 mt-0.5">96.4%</div>
                  </div>
                  <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 p-2.5">
                    <div className="text-xs font-medium text-slate-500">Policy Gate</div>
                    <div className="font-mono text-sm font-bold text-emerald-700 mt-0.5">Verified</div>
                  </div>
                  <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 p-2.5">
                    <div className="text-xs font-medium text-slate-500">SLA Target</div>
                    <div className="font-mono text-sm font-bold text-violet-700 mt-0.5">24h</div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        {/* SECTION 2: CASCADING IMPACT METRICS STRIP */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 py-14 lg:py-16">
          <AnimatedContent
            distance={40}
            duration={0.75}
            stagger={0.1}
            threshold={0.15}
            className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6"
          >
            {impactMetrics.map((metric) => (
              <div
                key={metric.label}
                className="rounded-2xl bg-white/80 backdrop-blur-xl border border-slate-200/80 p-5 sm:p-6 shadow-sm hover:shadow-md hover:border-indigo-200/90 transition-all"
              >
                <div className="font-mono text-3xl sm:text-4xl font-extrabold text-slate-900 tabular-nums">
                  <CountUp
                    to={metric.value}
                    suffix={metric.suffix}
                    duration={1.3}
                    trigger="view"
                  />
                </div>
                <div className="mt-2 text-sm font-bold text-slate-800">{metric.label}</div>
                <p className="mt-0.5 text-xs text-slate-500">{metric.sub}</p>
              </div>
            ))}
          </AnimatedContent>
        </section>

        {/* SECTION 3: "HOW AI TRIAGE WORKS" — POUR SCROLL STACK */}
        <section className="relative py-12 lg:py-20 border-y border-slate-200/80 bg-gradient-to-b from-white/50 via-indigo-50/35 to-white/60">
          <div className="max-w-5xl mx-auto px-4 sm:px-8 text-center space-y-3 mb-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-xs font-semibold text-indigo-700">
              <Globe2 size={13} />
              How AI Triage Works
            </span>

            <ScrollFloat
              effect="float"
              splitBy="words"
              animationDuration={0.9}
              stagger={0.04}
              scrollStart="top bottom-=10%"
              scrollEnd="center center"
              containerClassName="!my-2"
              textClassName="!text-3xl sm:!text-4xl lg:!text-[42px] !font-extrabold !tracking-tight !leading-tight text-slate-900"
            >
              {t.howItWorksTitle}
            </ScrollFloat>

            <ScrollReveal
              mode="enter"
              effect="rise"
              enableBlur={false}
              baseOpacity={0.15}
              baseRotation={0}
              baseOffset={18}
              duration={0.65}
              stagger={0.025}
              containerClassName="!my-0 max-w-2xl mx-auto"
              textClassName="!text-base sm:!text-lg !font-normal !leading-relaxed text-slate-600"
            >
              {t.howItWorksSub}
            </ScrollReveal>
          </div>

          <ScrollStack
            useWindowScroll
            smoothScroll={false}
            stackPosition="16%"
            itemDistance={72}
            itemStackDistance={22}
            itemScale={0.04}
            baseScale={0.9}
            dimAmount={0.04}
            holdDistance={120}
            className="max-w-5xl mx-auto"
          >
            {triageStages.map((stage) => {
              const Icon = stage.icon;
              return (
                <ScrollStackItem
                  key={stage.step}
                  itemClassName="!h-auto min-h-[260px] !rounded-2xl !p-6 sm:!p-9 !bg-white/90 backdrop-blur-xl border border-slate-200/85 !text-slate-900 shadow-lg"
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                    <div className="md:col-span-7 space-y-3.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center justify-center h-9 w-9 rounded-xl bg-gradient-to-br ${stage.accent} text-white font-mono text-xs font-bold shadow-xs`}
                        >
                          {stage.step}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${stage.pillBg}`}
                        >
                          <Icon size={13} />
                          {stage.tag}
                        </span>
                      </div>

                      <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                        {stage.title}
                      </h3>
                      <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                        {stage.description}
                      </p>
                    </div>

                    <div className="md:col-span-5 rounded-xl bg-slate-50/90 border border-slate-200/80 p-4 space-y-2.5">
                      <div className="text-[11px] font-mono uppercase tracking-wider font-semibold text-indigo-700">
                        {stage.badge}
                      </div>
                      <ul className="space-y-2">
                        {stage.highlights.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-2 text-xs sm:text-sm text-slate-700"
                          >
                            <CheckCircle2
                              size={15}
                              className="shrink-0 mt-0.5 text-emerald-600"
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </ScrollStackItem>
              );
            })}
          </ScrollStack>
        </section>

        {/* SECTION 4: DUAL ROLE ENTRY PORTALS */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 py-16 lg:py-24">
          <div className="max-w-2xl mb-10 space-y-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-indigo-700">
              Dual Civic Workspaces
            </span>
            <ScrollReveal
              mode="enter"
              effect="rise"
              enableBlur={false}
              baseRotation={0}
              baseOffset={20}
              containerClassName="!my-0"
              textClassName="!text-3xl sm:!text-4xl !font-extrabold !tracking-tight !leading-tight text-slate-900"
            >
              Built for Citizens & Municipal Officers
            </ScrollReveal>
          </div>

          <AnimatedContent
            distance={55}
            duration={0.8}
            stagger={0.14}
            threshold={0.15}
            className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8"
          >
            <SpotlightCard
              theme="light"
              spotlightColor="#4F46E5"
              intensity={0.14}
              borderGlow={0.45}
              className="!rounded-2xl !p-7 sm:!p-9 border border-slate-200/85 !bg-white/80 backdrop-blur-xl flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
                  <UserCheck size={20} />
                </div>
                <div className="space-y-2">
                  <h3 className="text-2xl font-bold tracking-tight text-slate-900">
                    {t.citizenPortal}
                  </h3>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    File complaints via guided 3-step intake or multilingual voice assistant, review your AI routing summary card, and track SLA resolution live.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCitizenPortal}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:brightness-105 text-white text-sm font-semibold shadow-sm transition-all cursor-pointer"
                >
                  <span>Open Citizen Portal</span>
                  <ArrowUpRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/auth/register")}
                  className="inline-flex items-center h-11 px-4 rounded-xl border border-slate-200 bg-white/80 hover:border-indigo-300 text-sm font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  {t.registerUser}
                </button>
              </div>
            </SpotlightCard>

            <SpotlightCard
              theme="light"
              spotlightColor="#0891B2"
              intensity={0.14}
              borderGlow={0.45}
              className="!rounded-2xl !p-7 sm:!p-9 border border-slate-200/85 !bg-white/80 backdrop-blur-xl flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-600 to-emerald-600 text-white shadow-sm">
                  <Building2 size={20} />
                </div>
                <div className="space-y-2">
                  <h3 className="text-2xl font-bold tracking-tight text-slate-900">
                    {t.officerPortal}
                  </h3>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    Manage prioritized triage queues, inspect AI field action plans, monitor 1.1 km spatial hotspot clusters, and forecast 7-day municipal demand.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleOfficerPortal}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                >
                  <span>Open Officer Command</span>
                  <ArrowUpRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/admin/map")}
                  className="inline-flex items-center h-11 px-4 rounded-xl border border-slate-200 bg-white/80 hover:border-cyan-400 text-sm font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  Hotspot Map
                </button>
              </div>
            </SpotlightCard>
          </AnimatedContent>
        </section>

        {/* SECTION 5: RECENT RESOLVED SHOWCASE */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pb-20 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200/80 pb-5">
            <div>
              <span className="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Verified Neighborhood Outcomes
              </span>
              <ScrollReveal
                mode="enter"
                effect="fade"
                enableBlur={false}
                baseRotation={0}
                baseOffset={14}
                containerClassName="!my-1"
                textClassName="!text-2xl sm:!text-3xl !font-bold !tracking-tight !leading-tight text-slate-900"
              >
                {t.recentResolvedTitle}
              </ScrollReveal>
            </div>
            <p className="text-sm text-slate-600 max-w-sm">{t.recentResolvedSub}</p>
          </div>

          <FadeContent
            effect="focus"
            duration={0.7}
            stagger={0.07}
            threshold={0.1}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5"
          >
            {resolvedShowcase.map((item) => (
              <article
                key={item.id}
                className="group rounded-2xl bg-white/80 backdrop-blur-xl border border-slate-200/80 overflow-hidden shadow-xs hover:shadow-md hover:border-indigo-200/90 transition-all flex flex-col"
              >
                <div className="relative aspect-[16/10] w-full bg-slate-100 overflow-hidden">
                  <Image
                    src={item.img}
                    alt={item.title}
                    fill
                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                      <span className="font-semibold text-slate-700">{item.id}</span>
                      <span>{item.dept}</span>
                    </div>
                    <h3 className="mt-1.5 text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                      {item.title}
                    </h3>
                  </div>
                  <span
                    className={`self-start font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${item.badgeClass}`}
                  >
                    {item.status}
                  </span>
                </div>
              </article>
            ))}
          </FadeContent>
        </section>

        {/* SECTION 6: FOOTER */}
        <footer className="border-t border-slate-200/80 bg-white/75 backdrop-blur-md py-8 px-4 sm:px-8">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
            <div className="font-mono font-medium">
              © {new Date().getFullYear()} SAMADHANAI · PUBLIC GRIEVANCE PORTAL
            </div>
            <div className="flex flex-wrap items-center gap-6 text-sm font-semibold text-slate-700">
              <Link000 href="/user" className="hover:text-indigo-600">
                {t.citizenPortal}
              </Link000>
              <Link000 href="/admin" className="hover:text-indigo-600">
                {t.officerPortal}
              </Link000>
              <Link003 href="mailto:kant19krishna@gmail.com" className="hover:text-indigo-600">
                Support
              </Link003>
              <Link001 href="/user/complaint" className="hover:text-indigo-600">
                Guided Form
              </Link001>
            </div>
          </div>
        </footer>
      </div>
    </ReactLenis>
  );
}
