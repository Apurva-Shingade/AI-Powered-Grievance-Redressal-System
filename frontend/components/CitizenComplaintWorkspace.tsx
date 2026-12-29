"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, CheckCircle } from "@phosphor-icons/react";

import Navbar from "@/components/Navbar";
import GovFooter from "@/components/GovFooter";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import CitizenAuthGate from "@/components/CitizenAuthGate";
import VoiceOrbAssistant from "@/components/VoiceOrbAssistant";
import GrievanceForm from "@/components/GrievanceForm";
import { useLanguage } from "@/components/LanguageContext";
import type { SimulatedGrievance } from "@/lib/grievance-store";

export default function CitizenComplaintWorkspace() {
  const { locale } = useLanguage();
  const [voiceDraft, setVoiceDraft] = useState<{
    key: number;
    text: string;
  }>({
    key: 0,
    text: "",
  });
  const [lastSubmitted, setLastSubmitted] = useState<SimulatedGrievance | null>(null);

  const handleVoiceCaptured = (text: string) => {
    setVoiceDraft((prev) => ({
      key: prev.key + 1,
      text,
    }));
  };

  return (
    <div className="relative min-h-screen bg-[#F7F5F0] text-[#1F2937] overflow-x-clip flex flex-col">
      <Navbar />

      <CitizenAuthGate
        pageTitle="Sign in to file a citizen grievance"
        pageSubtitle="Create a citizen account or sign in to speak with our interactive multilingual Voice Orb and submit your complaint."
      >
        <section className="relative border-b border-[#E2DED5] bg-[#FCFBFA] overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-45">
            <DotGrid
              dotSize={3}
              gap={26}
              baseColor="#D1CCC0"
              activeColor="#0B2545"
              opacity={0.65}
              fade={0.5}
              mouseInteraction
              clickShock={false}
            />
          </div>

          <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-8 pt-8 sm:pt-10 pb-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center gap-3 font-mono caption-3 uppercase text-[#133B6B]">
                <span className="inline-block h-px w-6 bg-[#0B2545]" />
                <span>Citizen Exclusive Intake · {locale.toUpperCase()}</span>
              </div>

              <SplitText
                text="File a Civic Complaint"
                tag="h1"
                trigger="load"
                splitType="words"
                effect="rise"
                delay={20}
                duration={0.45}
                textAlign="left"
                className="heading-2 text-[#0B2545]"
              />

              <p className="body-3 text-[#4B5563]">
                Speak with our interactive multilingual Voice Orb in English, Hindi, or Marathi, or enter your complaint details below to route straight into live triage.
              </p>
            </div>

            <Link
              href="/user/dashboard"
              className="self-start lg:self-end inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg border border-[#D1CCC0] bg-white hover:bg-[#EFECE6] text-[#0B2545] button-sm transition-colors"
            >
              <span>View Pending Status Dashboard</span>
              <ArrowUpRight size={16} weight="regular" />
            </Link>
          </div>
        </section>

        <main id="main-content" className="max-w-6xl w-full mx-auto flex-1 px-4 sm:px-8 py-10 space-y-8">
          <VoiceOrbAssistant onTranscriptCaptured={handleVoiceCaptured} />

          {lastSubmitted && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle size={20} weight="regular" className="text-[#138808] shrink-0 mt-0.5" />
                <div>
                  <p className="title-3 text-[#138808]">
                    Ticket {lastSubmitted.id} logged as {lastSubmitted.status}
                  </p>
                  <p className="body-6 text-[#1F2937]">
                    Track pending updates and SLA progress directly on your Citizen Dashboard.
                  </p>
                </div>
              </div>
              <Link
                href="/user/dashboard"
                className="inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#0B2545] hover:bg-[#133B6B] text-white button-sm shrink-0"
              >
                <span>Open Citizen Dashboard</span>
                <ArrowRight size={15} weight="regular" />
              </Link>
            </div>
          )}

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="heading-4 text-[#0B2545]">Complaint Details &amp; AI Triage</h2>
              <span className="caption-3 font-mono text-[#4B5563]">
                Multilingual EN / हिंदी / मराठी Supported
              </span>
            </div>

            <GrievanceForm
              key={voiceDraft.key}
              defaultDescription={voiceDraft.text}
              defaultSource={voiceDraft.key > 0 ? "Voice Dictation" : "Web Portal"}
              onSubmitted={(g) => setLastSubmitted(g)}
            />
          </section>
        </main>
      </CitizenAuthGate>

      <GovFooter />
    </div>
  );
}
