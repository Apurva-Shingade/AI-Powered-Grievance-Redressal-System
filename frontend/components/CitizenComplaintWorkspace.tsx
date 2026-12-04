"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, CheckCircle } from "@phosphor-icons/react";

import Navbar from "@/components/Navbar";
import DotGrid from "@/components/DotGrid";
import SplitText from "@/components/SplitText";
import CitizenAuthGate from "@/components/CitizenAuthGate";
import VoiceOrbAssistant from "@/components/VoiceOrbAssistant";
import GrievanceForm from "@/components/GrievanceForm";
import { useLanguage } from "@/components/LanguageContext";
import { DISTRICT_LOCATIONS, type SimulatedGrievance } from "@/lib/grievance-store";

export default function CitizenComplaintWorkspace() {
  const { locale } = useLanguage();
  const [voiceDraft, setVoiceDraft] = useState<{
    key: number;
    text: string;
    locId: string;
  }>({
    key: 0,
    text: "",
    locId: DISTRICT_LOCATIONS[0].id,
  });
  const [lastSubmitted, setLastSubmitted] = useState<SimulatedGrievance | null>(null);

  const handleVoiceCaptured = (text: string, locId?: string) => {
    setVoiceDraft((prev) => ({
      key: prev.key + 1,
      text,
      locId: locId ?? prev.locId,
    }));
  };

  return (
    <div className="relative min-h-screen bg-[#FAFAFA] text-[#18181B] overflow-x-clip">
      <Navbar />

      <CitizenAuthGate
        pageTitle="Sign in to file a citizen grievance"
        pageSubtitle="Create a citizen account or sign in to speak with our interactive multilingual Voice Orb and submit your complaint."
      >
        <section className="relative border-b border-[#E4E4E7] bg-white overflow-hidden">
          <div className="pointer-events-none absolute inset-0 opacity-45">
            <DotGrid
              dotSize={3}
              gap={26}
              baseColor="#D4D4D8"
              activeColor="#1D4ED8"
              opacity={0.65}
              fade={0.5}
              mouseInteraction
              clickShock={false}
            />
          </div>

          <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-8 pt-28 pb-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex items-center gap-3 font-mono caption-3 uppercase text-[#1D4ED8]">
                <span className="inline-block h-px w-6 bg-[#18181B]" />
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
                className="heading-2 text-[#18181B]"
              />

              <p className="body-3 text-[#52525B]">
                Speak with our interactive multilingual Voice Orb in English, Hindi, or Marathi, or enter your complaint details below to route straight into live triage.
              </p>
            </div>

            <Link
              href="/user/dashboard"
              className="self-start lg:self-end inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg border border-[#D4D4D8] bg-white hover:bg-[#F4F4F5] text-[#18181B] button-sm transition-colors"
            >
              <span>View Pending Status Dashboard</span>
              <ArrowUpRight size={16} weight="regular" />
            </Link>
          </div>
        </section>

        <main className="max-w-6xl mx-auto px-4 sm:px-8 py-10 space-y-8">
          <VoiceOrbAssistant onTranscriptCaptured={handleVoiceCaptured} />

          {lastSubmitted && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle size={20} weight="regular" className="text-[#047857] shrink-0 mt-0.5" />
                <div>
                  <p className="title-3 text-[#047857]">
                    Ticket {lastSubmitted.id} logged as {lastSubmitted.status}
                  </p>
                  <p className="body-6 text-[#18181B]">
                    Track pending updates and SLA progress directly on your Citizen Dashboard.
                  </p>
                </div>
              </div>
              <Link
                href="/user/dashboard"
                className="inline-flex items-center gap-2 min-h-11 px-4 py-2 rounded-lg bg-[#18181B] hover:bg-[#27272A] text-white button-sm shrink-0"
              >
                <span>Open Citizen Dashboard</span>
                <ArrowRight size={15} weight="regular" />
              </Link>
            </div>
          )}

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="heading-4 text-[#18181B]">Complaint Details & AI Triage</h2>
              <span className="caption-3 font-mono text-[#52525B]">
                Multilingual EN / हिंदी / मराठी Supported
              </span>
            </div>

            <GrievanceForm
              key={voiceDraft.key}
              defaultDescription={voiceDraft.text}
              defaultLocId={voiceDraft.locId}
              defaultSource={voiceDraft.key > 0 ? "Voice Dictation" : "Web Portal"}
              onSubmitted={(g) => setLastSubmitted(g)}
            />
          </section>
        </main>
      </CitizenAuthGate>
    </div>
  );
}
