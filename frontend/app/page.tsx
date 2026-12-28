"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { motion, useScroll, useSpring, useTransform } from "framer-motion";
import ReactLenis, { useLenis } from "lenis/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import {
  ArrowRight,
  ArrowUpRight,
  Buildings,
  CaretDown,
  CheckCircle,
  Clock,
  Drop,
  ShieldCheck,
  ShieldWarning,
  Users,
  Wrench,
  X,
} from "@phosphor-icons/react";

import Navbar from "@/components/Navbar";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import RotatingText from "@/components/RotatingText";
import CountUp from "@/components/CountUp";
import TaglineReveal from "@/components/TaglineReveal";
import ScrollStack, { ScrollStackItem } from "@/components/ScrollStack";
import ScrollReveal from "@/components/ScrollReveal";
import ScrollFloat from "@/components/ScrollFloat";
import AnimatedContent from "@/components/AnimatedContent";
import SpotlightCard from "@/components/SpotlightCard";
import ClickSpark from "@/components/ClickSpark";
import { HoverExpand_001 } from "@/components/ui/skiper-ui/skiper52";
import { Link000, Link001, Link003 } from "@/components/ui/skiper-ui/skiper40";
import { useLanguage } from "@/components/LanguageContext";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

function LenisScrollTriggerBridge() {
  useLenis(() => {
    ScrollTrigger.update();
  });
  return null;
}

const FAQ_ITEMS = [
  {
    q: "How fast does an urgent safety grievance reach the District Collector?",
    a: "Reports flagged as Type 1 Sensitive route straight to the Rank 1 District Authority queue within seconds, carrying exact ward coordinates, landmark data, and citizen escalation priority.",
  },
  {
    q: "Can citizens report issues in Marathi or Hindi using voice?",
    a: "Yes. Residents can switch between English, Hindi, and Marathi in the top bar and dictate directly with the microphone. Every submission displays a confirmation summary before filing.",
  },
  {
    q: "What stops accidental pocket dials or test entries from flooding officers?",
    a: "Type 3 noise filtering intercepts blank, gibberish, or accidental submissions with a polite prompt and a one click Edit and Resubmit option, keeping municipal queues focused on real civic work.",
  },
  {
    q: "What happens when multiple neighbors report the same burst water pipe?",
    a: "Duplicate reports within the same locality and time window link under a shared incident record so crews dispatch once while every resident retains their individual tracking receipt.",
  },
  {
    q: "Can a citizen reopen a grievance if work on the ground is incomplete?",
    a: "Yes. Every closed ticket includes a citizen verification check. Disputing a closure returns the grievance to active inspection with full SLA history preserved.",
  },
  {
    q: "Do District Officers need special hardware to manage the Rank Hierarchy?",
    a: "No. Officer Command runs directly in any desktop or mobile browser with live transfer controls from Rank 1 down to subordinate municipal directorates.",
  },
];

const LEGAL_COPY = {
  privacy: {
    title: "Privacy Notice",
    body: "LokVani AI collects only the grievance text, selected municipal ward, and optional contact details needed for civic resolution. Diagnostic logs redact personal identifiers before entering audit traces.",
  },
  terms: {
    title: "Terms of Civic Service",
    body: "Submitted grievances are routed by automated three tier policy triage. Critical safety risks remain locked under Rank 1 human review and are never closed without accountable authority verification.",
  },
} as const;

export default function HomePage() {
  const router = useRouter();
  const { locale, t } = useLanguage();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<"privacy" | "terms" | null>(null);

  const heroRef = useRef<HTMLElement>(null);
  const impactPourRef = useRef<HTMLElement>(null);
  const footerPourRef = useRef<HTMLElement>(null);

  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const heroScale = useTransform(heroProgress, [0, 1], [1, 0.96]);

  // Liquid Pour Progress — Impact Section
  const { scrollYProgress: rawImpactPour } = useScroll({
    target: impactPourRef,
    offset: ["start 88%", "center 42%"],
  });
  const impactPour = useSpring(rawImpactPour, {
    stiffness: 75,
    damping: 18,
    restDelta: 0.001,
  });
  const impactLiquidY = useTransform(impactPour, [0, 1], ["100%", "0%"]);
  const impactStreamH = useTransform(impactPour, [0, 0.2, 0.9, 1], [0, 72, 72, 16]);
  const impactStreamOp = useTransform(impactPour, [0, 0.08, 0.92, 1], [0, 1, 1, 0.2]);

  // Liquid Pour Progress — Footer Section
  const { scrollYProgress: rawFooterPour } = useScroll({
    target: footerPourRef,
    offset: ["start 92%", "end 98%"],
  });
  const footerPour = useSpring(rawFooterPour, {
    stiffness: 70,
    damping: 18,
    restDelta: 0.001,
  });
  const footerLiquidY = useTransform(footerPour, [0, 1], ["100%", "0%"]);
  const footerStreamH = useTransform(footerPour, [0, 0.25, 0.95, 1], [0, 56, 56, 12]);
  const footerStreamOp = useTransform(footerPour, [0, 0.1, 0.92, 1], [0, 1, 1, 0.2]);

  const carouselSlides = [
    {
      src: "/civic-action-hero.jpg",
      alt: "Water main and roadway drainage repair crew inspecting reported grievance",
      code: "GRV 2409 · WATER MAIN AND DRAINAGE",
    },
    {
      src: "/pexels-dibakar-roy-2432543-26202097.jpg",
      alt: "Monsoon street flooding and barricade inspection",
      code: "GRV 2402 · STORM WATER RELIEF",
    },
    {
      src: "/pexels-tomfisk-5526877.jpg",
      alt: "Industrial riverfront discharge inspection and sealing",
      code: "GRV 2398 · POLLUTION CONTROL",
    },
    {
      src: "/pexels-francesco-ungaro-9953451.jpg",
      alt: "Damaged municipal streetlight pole replacement",
      code: "GRV 2395 · STREETLIGHT REPAIR",
    },
    {
      src: "/pexels-sametcolakoglu-12894972.jpg",
      alt: "Urban pedestrian bottleneck barrier deployment",
      code: "GRV 2404 · URBAN TRANSIT",
    },
  ];

  const impactStats = [
    {
      value: 1428,
      suffix: "+",
      decimals: 0,
      label: "Grievances resolved",
      sub: "Verified across 24 municipal wards",
      icon: Wrench,
      tint: "text-[#18181B] bg-[#F4F4F5] border-[#E4E4E7]",
    },
    {
      value: 18.4,
      suffix: "h",
      decimals: 1,
      label: "Median response SLA",
      sub: "Mandatory Rank 1 triage window",
      icon: Clock,
      tint: "text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]",
    },
    {
      value: 5,
      suffix: "",
      decimals: 0,
      label: "Ranked authorities",
      sub: "District Collectorate and directorates",
      icon: Buildings,
      tint: "text-[#047857] bg-[#ECFDF5] border-[#A7F3D0]",
    },
    {
      value: 97.6,
      suffix: "%",
      decimals: 1,
      label: "Routing precision",
      sub: "Three tier policy classification",
      icon: ShieldCheck,
      tint: "text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]",
    },
  ];

  const triageStages = [
    {
      step: "01",
      tag: "Type 1 · Sensitive Escalation",
      title: "Critical safety and health issues route straight to Rank 1",
      description:
        "Hospital negligence, drinking water contamination, or electrical hazards bypass lower queues and escalate to the District Collectorate with exact GPS coordinates.",
      tagBg: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
      highlights: [
        "Mandatory District Authority Rank 1 human review",
        "One click transfer override to Health or Fire teams",
        "Live GPS coordinates and landmark dossier panel",
      ],
    },
    {
      step: "02",
      tag: "Type 2 · Automated Dispatch",
      title: "Routine civic faults generate instant field work orders",
      description:
        "Streetlight outages, missed sanitation pickups, or local road repairs receive numbered work orders and dispatch directly to municipal maintenance crews.",
      tagBg: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
      highlights: [
        "Zero District Collector bottleneck on routine filings",
        "Instant numbered work order with SLA target time",
        "Voice and text intake in English, Hindi, and Marathi",
      ],
    },
    {
      step: "03",
      tag: "Type 3 · Noise Guardrail",
      title: "Accidental or unclear submissions are caught cleanly",
      description:
        "Pocket dials, repeated test inputs, or incomplete notes are held out of officer queues while offering citizens a direct Edit and Resubmit recovery flow.",
      tagBg: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
      highlights: [
        "Clear notice card explains why the entry paused",
        "Edit and Resubmit keeps existing complaint text intact",
        "Protects field officer focus for urgent neighborhood work",
      ],
    },
  ];

  const benefitGrid = [
    {
      title: "Zero paper queues across languages",
      detail:
        "Citizens speak naturally in English, Hindi, or Marathi and inspect extracted ward details on a single confirmation card before filing.",
    },
    {
      title: "Deterministic human lock on safety risks",
      detail:
        "Sensitive hospital, sanitation, and fire incidents lock into Rank 1 human review so automated rules never close critical hazards prematurely.",
    },
    {
      title: "Spatial duplicate merging without dropped tickets",
      detail:
        "Related reports within the same ward cluster into one shared incident for crew dispatch while every resident keeps an independent receipt.",
    },
    {
      title: "Proactive pre breach escalation alerts",
      detail:
        "Tickets approaching 75% of their SLA target notify supervisory desks automatically, and residents can dispute incomplete closures directly.",
    },
  ];

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_ITEMS.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  const heroLineOne = locale === "en" ? "Report local civic issues" : t.heroTitle;

  return (
    <ReactLenis root options={{ lerp: 0.08, smoothWheel: true, wheelMultiplier: 0.95 }}>
      <LenisScrollTriggerBridge />

      <div className="relative min-h-screen bg-[#FAFAFA] text-[#18181B] overflow-x-clip">
        <Navbar />

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, "\\u003c") }}
        />

        {/* ============================================================
            SECTION 1: HERO (NO EYEBROW, <=680PX HEADLINE, ONE PRIMARY CTA)
            ============================================================ */}
        <section ref={heroRef} className="relative bg-[#FAFAFA] pt-28 pb-16 lg:pt-32 lg:pb-24 overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-40">
            <DotGrid
              dotSize={3}
              gap={26}
              baseColor="#D4D4D8"
              activeColor="#1D4ED8"
              proximity={130}
              strength={0.5}
              opacity={0.75}
              fade={0.5}
              mouseInteraction
              clickShock={false}
            />
          </div>

          <motion.div
            style={{ scale: heroScale }}
            className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 space-y-12 will-change-transform"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              {/* Left 6 Columns */}
              <div className="lg:col-span-6 space-y-6">
                <div className="max-w-[680px] space-y-2">
                  <SplitText
                    text={heroLineOne}
                    tag="h1"
                    trigger="load"
                    splitType="words"
                    effect="rise"
                    delay={20}
                    duration={0.48}
                    textAlign="left"
                    className="heading-1 text-[#18181B]"
                  />
                  <span className="block heading-1 bg-gradient-to-r from-[#000000] to-[#666666] bg-clip-text text-transparent">
                    resolved at the right desk
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 title-2 text-[#18181B]">
                  <span>Routed live to</span>
                  <RotatingText
                    texts={[
                      "District Authority Rank 1",
                      "Water and Sanitation Board",
                      "Municipal Roads and Lighting",
                      "Health and Fire Directorate",
                    ]}
                    effect="slide"
                    rotationInterval={2400}
                    highlight
                    highlightColor="#EFF6FF"
                    mainClassName="title-4 text-[#1D4ED8] rounded-lg border border-[#E4E4E7]"
                  />
                </div>

                <p className="max-w-[680px] text-lg font-normal leading-7 text-[#52525B]">
                  Speak or write in English, Hindi, or Marathi. LokVani AI triages urgency in seconds, pins exact ward coordinates, and keeps every citizen updated from filing to closure.
                </p>

                {/* Single Primary CTA Above the Fold + Social Proof Line */}
                <div className="pt-2 space-y-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <ClickSpark
                      sparkColor={["#18181B", "#1D4ED8", "#059669"]}
                      sparkCount={10}
                      sparkRadius={24}
                    >
                      <button
                        type="button"
                        onClick={() => router.push("/user/complaint")}
                        className="inline-flex items-center gap-2 px-3 py-2 min-h-11 rounded-lg bg-[#18181B] hover:bg-[#27272A] active:scale-[0.98] text-white button-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                      >
                        <span>Report an issue now</span>
                        <ArrowRight size={16} weight="regular" />
                      </button>
                    </ClickSpark>

                    <Link000
                      href="/user/dashboard"
                      className="title-4 text-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded"
                    >
                      Check pending status
                    </Link000>
                  </div>

                  <p className="caption-1 font-mono text-[#52525B]">
                    1,428 civic grievances verified closed across 24 municipal wards
                  </p>
                </div>
              </div>

              {/* Right 6 Columns: Nested-Radius Authentic Field Photo Card (16px outer - 8px pad = 8px inner) */}
              <div className="lg:col-span-6">
                <figure className="rounded-2xl border border-[#E4E4E7] bg-white p-2 shadow-xs">
                  <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg bg-[#F4F4F5]">
                    <Image
                      src="/civic-action-hero.jpg"
                      alt="Municipal civic engineering crew repairing reported neighborhood water main and roadway drainage with resident"
                      fill
                      priority
                      className="object-cover"
                    />
                  </div>
                  <figcaption className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="caption-3 font-mono uppercase text-[#1D4ED8] block">
                        LIVE FIELD REDRESSAL · WARD 14
                      </span>
                      <span className="title-3 text-[#18181B]">
                        Water main excavation and drainage grate restoration
                      </span>
                    </div>
                    <span className="caption-3 font-mono px-2 py-1 rounded bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]">
                      DISPATCHED
                    </span>
                  </figcaption>
                </figure>
              </div>
            </div>

            {/* Fitted Skiper UI Creative Field Operations Carousel (16px outer - 8px pad = 8px inner panels) */}
            <div className="pt-2 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-2">
                <div>
                  <span className="caption-3 font-mono uppercase text-[#1D4ED8]">
                    Field Operations Record
                  </span>
                  <h2 className="heading-4 text-[#18181B] mt-1">
                    Reported issues to verified ground action
                  </h2>
                </div>
                <span className="body-6 text-[#52525B]">
                  Select any panel to inspect ticket action
                </span>
              </div>

              <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

              <div className="rounded-2xl border border-[#E4E4E7] bg-white p-2 shadow-xs">
                <HoverExpand_001 images={carouselSlides} />
              </div>
            </div>
          </motion.div>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            SECTION 2: FLAT SOLID LIQUID POUR SCROLL (#F4F4F5 ON #FAFAFA)
            ============================================================ */}
        <section ref={impactPourRef} className="relative overflow-hidden bg-[#FAFAFA] py-20 lg:py-24">
          <motion.div
            aria-hidden="true"
            style={{ height: impactStreamH, opacity: impactStreamOp }}
            className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 z-20"
          >
            <div className="w-4 h-full rounded-b bg-[#18181B]" />
          </motion.div>

          <motion.div
            aria-hidden="true"
            style={{ y: impactLiquidY }}
            className="pointer-events-none absolute inset-0 z-0 will-change-transform"
          >
            <div className="relative w-full h-16 -mt-14 overflow-hidden">
              <motion.svg
                viewBox="0 0 1200 120"
                preserveAspectRatio="none"
                animate={{ x: ["0%", "-25%", "0%"] }}
                transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
                className="absolute bottom-0 left-0 w-[135%] h-full"
              >
                <path
                  d="M0,45 C180,95 360,0 540,48 C720,96 900,10 1080,52 C1140,66 1180,58 1200,50 L1200,120 L0,120 Z"
                  fill="#E4E4E7"
                />
                <path
                  d="M0,62 C200,15 400,105 600,58 C800,12 1000,98 1200,56 L1200,120 L0,120 Z"
                  fill="#F4F4F5"
                />
              </motion.svg>
            </div>
            <div className="w-full h-[120%] bg-[#F4F4F5]" />
          </motion.div>

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="rounded-2xl bg-white border border-[#E4E4E7] p-6 max-w-2xl shadow-xs">
                <div className="inline-flex items-center gap-2 caption-3 font-mono uppercase text-[#1D4ED8]">
                  <Drop size={16} weight="regular" className="text-[#1D4ED8]" />
                  <span>District Accountability</span>
                </div>
                <h2 className="heading-3 text-[#18181B] mt-2">
                  Measured neighborhood resolution across every ward
                </h2>
                <p className="body-3 text-[#52525B] mt-2">
                  Every citizen filing enters structured policy triage, ward level GPS inspection, and tracked SLA completion.
                </p>
              </div>

              <div className="rounded-lg bg-white border border-[#E4E4E7] px-4 py-3 caption-3 font-mono text-[#18181B] self-start md:self-end shadow-xs">
                LIVE DISTRICT TELEMETRY · 24 WARDS
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {impactStats.map((stat) => {
                const Icon = stat.icon;
                return (
                  <SpotlightCard
                    key={stat.label}
                    theme="light"
                    spotlightColor="#1D4ED8"
                    intensity={0.05}
                    borderGlow={0.2}
                    className="!rounded-2xl !p-6 border border-[#E4E4E7] !bg-white !shadow-xs"
                  >
                    <div className="flex items-center justify-between mb-4">
                      <span
                        className={`inline-flex h-10 w-10 items-center justify-center rounded-lg border ${stat.tint}`}
                      >
                        <Icon size={20} weight="regular" />
                      </span>
                      <span className="caption-4 font-mono uppercase text-[#52525B]">
                        VERIFIED
                      </span>
                    </div>

                    <div className="font-mono heading-3 tabular-nums text-[#18181B]">
                      <CountUp
                        to={stat.value}
                        decimals={stat.decimals}
                        suffix={stat.suffix}
                        duration={1.2}
                        trigger="view"
                      />
                    </div>
                    <h3 className="mt-2 title-2 text-[#18181B]">{stat.label}</h3>
                    <p className="mt-1 body-6 text-[#52525B]">{stat.sub}</p>
                  </SpotlightCard>
                );
              })}
            </div>
          </div>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            SECTION 3: MANDATORY WORD-BY-WORD TAGLINE REVEAL (B11)
            ============================================================ */}
        <section className="bg-[#FAFAFA] py-20 lg:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 flex flex-col items-center text-center">
            <TaglineReveal
              lines={[
                "Every neighborhood report reaches accountability",
                "never lost inside a silent queue",
              ]}
              className="flex flex-col items-center"
            />
          </div>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            SECTION 4: STICKY 3-TIER TRIAGE WORKFLOW (SCROLLSTACK + SCROLLFLOAT)
            ============================================================ */}
        <section className="bg-[#FAFAFA] py-16 lg:py-24">
          <div className="max-w-5xl mx-auto px-4 sm:px-8 text-center space-y-3 mb-8">
            <span className="caption-3 font-mono uppercase text-[#1D4ED8]">
              Three Tier Grievance Architecture
            </span>

            <ScrollFloat
              effect="float"
              splitBy="words"
              animationDuration={0.85}
              stagger={0.04}
              scrollStart="top bottom-=10%"
              scrollEnd="center center"
              containerClassName="!my-1"
              textClassName="!text-3xl sm:!text-4xl !font-semibold !tracking-tight !leading-10 text-[#18181B]"
            >
              Three steps from citizen voice to verified closure
            </ScrollFloat>

            <ScrollReveal
              mode="enter"
              effect="rise"
              enableBlur={false}
              baseOpacity={0.25}
              baseRotation={0}
              baseOffset={18}
              duration={0.65}
              stagger={0.025}
              containerClassName="!my-0 max-w-2xl mx-auto"
              textClassName="!text-base sm:!text-lg !font-normal !leading-7 text-[#52525B]"
            >
              Describe your issue naturally without long forms or counter visits.
            </ScrollReveal>
          </div>

          <ScrollStack
            useWindowScroll
            smoothScroll={false}
            stackPosition="16%"
            itemDistance={68}
            itemStackDistance={20}
            itemScale={0.04}
            baseScale={0.91}
            dimAmount={0.03}
            holdDistance={100}
            className="max-w-5xl mx-auto"
          >
            {triageStages.map((stage) => (
              <ScrollStackItem
                key={stage.step}
                itemClassName="!h-auto min-h-[250px] !rounded-3xl !p-4 sm:!p-6 !bg-white border border-[#E4E4E7] !text-[#18181B] shadow-xs"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                  <div className="md:col-span-7 space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center justify-center h-9 w-9 rounded-lg bg-[#F4F4F5] border border-[#E4E4E7] font-mono body-4 text-[#18181B]">
                        {stage.step}
                      </span>
                      <span className={`px-3 py-1 rounded-md border caption-3 font-mono ${stage.tagBg}`}>
                        {stage.tag}
                      </span>
                    </div>
                    <h3 className="heading-5 text-[#18181B]">{stage.title}</h3>
                    <p className="body-3 text-[#52525B]">{stage.description}</p>
                  </div>

                  {/* Nested radius: 24px (3xl) - 16px (p-4) = 8px (rounded-lg) */}
                  <div className="md:col-span-5 rounded-lg bg-[#FAFAFA] border border-[#E4E4E7] p-4 space-y-3">
                    <span className="caption-3 font-mono uppercase text-[#18181B] block">
                      Routing Protocol
                    </span>
                    <ul className="space-y-2">
                      {stage.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2 body-6 text-[#18181B]">
                          <CheckCircle size={16} weight="regular" className="shrink-0 mt-0.5 text-[#059669]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </ScrollStackItem>
            ))}
          </ScrollStack>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            SECTION 5: OUTCOME BENEFITS & DUAL WORKSPACE CARDS
            ============================================================ */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 py-16 lg:py-24 space-y-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              <span className="caption-3 font-mono uppercase text-[#1D4ED8]">
                Operational Outcomes
              </span>
              <h2 className="heading-3 text-[#18181B]">
                Built for residents and district leadership together
              </h2>
              <p className="body-3 text-[#52525B]">
                Automated triage clears routine noise while giving Rank 1 administrators full coordinate visibility and transfer control.
              </p>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {benefitGrid.map((benefit) => (
                <article
                  key={benefit.title}
                  className="rounded-xl bg-white border border-[#E4E4E7] p-6 space-y-2 shadow-xs"
                >
                  <h3 className="title-2 text-[#18181B]">{benefit.title}</h3>
                  <p className="body-6 text-[#52525B]">{benefit.detail}</p>
                </article>
              ))}
            </div>
          </div>

          <AnimatedContent
            distance={45}
            wipe="down"
            duration={0.8}
            stagger={0.14}
            threshold={0.15}
            className="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            <div className="rounded-2xl bg-white border border-[#E4E4E7] p-8 shadow-xs flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8]">
                  <Users size={20} weight="regular" />
                </span>
                <span className="block caption-3 font-mono uppercase text-[#1D4ED8]">
                  Resident Workspace
                </span>
                <h3 className="heading-4 text-[#18181B]">
                  Citizen Three Tier Intake Portal
                </h3>
                <p className="body-3 text-[#52525B]">
                  Test Type 1 District Authority escalations, Type 2 automated work orders, or Type 3 noise filtering with preset scenarios and ward GPS tagging.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => router.push("/user")}
                  className="inline-flex items-center gap-2 px-3 py-2 min-h-11 rounded-lg bg-[#18181B] hover:bg-[#27272A] active:scale-[0.98] text-white button-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  <span>Open Citizen Portal</span>
                  <ArrowUpRight size={16} weight="regular" />
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/user/complaint")}
                  className="inline-flex items-center px-3 py-2 min-h-11 rounded-lg border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] active:scale-[0.98] button-md text-[#18181B] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  Guided Form
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-[#18181B] border border-[#18181B] text-white p-8 shadow-xs flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#27272A] border border-[#3F3F46] text-white">
                  <ShieldWarning size={20} weight="regular" />
                </span>
                <span className="block caption-3 font-mono uppercase text-[#A1A1AA]">
                  Rank 1 Collectorate
                </span>
                <h3 className="heading-4 text-white">
                  District Authority Command Center
                </h3>
                <p className="body-3 text-[#D4D4D8]">
                  Inspect exact street coordinates and landmarks, transfer Rank 1 sensitive tickets to subordinate boards, and edit the Authorities Rank Database.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => router.push("/admin")}
                  className="inline-flex items-center gap-2 px-3 py-2 min-h-11 rounded-lg bg-white hover:bg-[#F4F4F5] active:scale-[0.98] text-[#18181B] button-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  <span>Open Officer Command</span>
                  <ArrowUpRight size={16} weight="regular" />
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/admin/map")}
                  className="inline-flex items-center px-3 py-2 min-h-11 rounded-lg border border-[#3F3F46] bg-[#18181B] hover:bg-[#27272A] active:scale-[0.98] button-md text-white transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  Hotspot Map
                </button>
              </div>
            </div>
          </AnimatedContent>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            SECTION 6: FREQUENT QUESTIONS & ACCOUNTABILITY PLEDGE
            ============================================================ */}
        <section className="bg-[#FAFAFA] py-16 lg:py-24">
          <div className="max-w-5xl mx-auto px-4 sm:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-2 max-w-[680px]">
                <span className="caption-3 font-mono uppercase text-[#1D4ED8]">
                  Frequently Asked Questions
                </span>
                <h2 className="heading-3 text-[#18181B]">
                  Clear answers before you submit
                </h2>
              </div>
              <div className="rounded-lg bg-white border border-[#E4E4E7] px-4 py-3 caption-2 text-[#18181B]">
                Free public service · Full dispute reopen rights · Zero silent drops
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl bg-white border border-[#E4E4E7] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left cursor-pointer hover:bg-[#F4F4F5] transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                    >
                      <span className="title-3 text-[#18181B]">{item.q}</span>
                      <CaretDown
                        size={18}
                        weight="regular"
                        className={`shrink-0 text-[#52525B] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <>
                        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />
                        <div className="px-6 py-4 body-6 text-[#52525B]">{item.a}</div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <div className="h-px w-full bg-[#E4E4E7]" aria-hidden="true" />

        {/* ============================================================
            FOOTER SECTION: FLAT SOLID OBSIDIAN LIQUID POUR WAVE + LEGAL
            ============================================================ */}
        <footer ref={footerPourRef} className="relative overflow-hidden bg-[#FAFAFA] py-16 px-4 sm:px-8">
          <motion.div
            aria-hidden="true"
            style={{ height: footerStreamH, opacity: footerStreamOp }}
            className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 z-20"
          >
            <div className="w-4 h-full rounded-b bg-[#18181B]" />
          </motion.div>

          <motion.div
            aria-hidden="true"
            style={{ y: footerLiquidY }}
            className="pointer-events-none absolute inset-0 z-0 will-change-transform"
          >
            <div className="relative w-full h-14 -mt-12 overflow-hidden">
              <motion.svg
                viewBox="0 0 1200 120"
                preserveAspectRatio="none"
                animate={{ x: ["0%", "-20%", "0%"] }}
                transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
                className="absolute bottom-0 left-0 w-[130%] h-full"
              >
                <path
                  d="M0,48 C220,96 420,8 640,56 C860,104 1020,16 1200,52 L1200,120 L0,120 Z"
                  fill="#27272A"
                />
                <path
                  d="M0,64 C240,18 460,100 680,56 C900,12 1060,90 1200,58 L1200,120 L0,120 Z"
                  fill="#18181B"
                />
              </motion.svg>
            </div>
            <div className="w-full h-[120%] bg-[#18181B]" />
          </motion.div>

          <div className="relative z-10 max-w-7xl mx-auto rounded-2xl bg-white border border-[#E4E4E7] px-6 py-4 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="caption-3 font-mono text-[#18181B]">
              © {new Date().getFullYear()} LOKVANI AI · PUBLIC GRIEVANCE RECORD
            </div>
            <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2.5 body-2 text-[#18181B]">
              <Link000 href="/user" className="hover:text-[#1D4ED8]">
                {t.citizenPortal}
              </Link000>
              <Link000 href="/admin" className="hover:text-[#1D4ED8]">
                Officer Command
              </Link000>
              <Link000 href="/observability" className="hover:text-[#1D4ED8]">
                Live Traces
              </Link000>
              <Link003 href="mailto:kant19krishna@gmail.com" className="hover:text-[#1D4ED8]">
                Support
              </Link003>
              <Link001 href="/user/complaint" className="hover:text-[#1D4ED8]">
                Guided Form
              </Link001>
              <button
                type="button"
                onClick={() => setLegalModal("privacy")}
                className="body-5 text-[#52525B] hover:text-[#1D4ED8] cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalModal("terms")}
                className="body-5 text-[#52525B] hover:text-[#1D4ED8] cursor-pointer"
              >
                Terms of Service
              </button>
            </nav>
          </div>
        </footer>

        {legalModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="legal-modal-title"
            className="fixed inset-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4"
          >
            <div className="max-w-md w-full rounded-2xl bg-white border border-[#E4E4E7] p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 id="legal-modal-title" className="heading-5 text-[#18181B]">
                  {LEGAL_COPY[legalModal].title}
                </h2>
                <button
                  type="button"
                  onClick={() => setLegalModal(null)}
                  aria-label="Close legal notice"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#D4D4D8] bg-white text-[#52525B] hover:text-[#18181B] cursor-pointer"
                >
                  <X size={18} weight="regular" />
                </button>
              </div>
              <p className="body-3 text-[#52525B]">{LEGAL_COPY[legalModal].body}</p>
            </div>
          </div>
        )}
      </div>
    </ReactLenis>
  );
}
