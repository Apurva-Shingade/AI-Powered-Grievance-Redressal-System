import type { Metadata, Viewport } from "next";
import { Noto_Sans, Noto_Sans_Devanagari } from "next/font/google";
import "./globals.css";
import { LanguageProvider } from "@/components/LanguageContext";
import NetworkStatusBanner from "@/components/NetworkStatusBanner";

const notoSans = Noto_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-noto-sans",
  display: "swap",
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-noto-devanagari",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0B2545",
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "LokVani AI — Civic Grievance Redressal & District Authority Command",
  description:
    "Public grievance intake, three tier AI routing, Rank 1 District Authority evaluation, and transparent neighborhood resolution.",
  openGraph: {
    title: "LokVani AI — Civic Grievance Redressal & District Authority Command",
    description:
      "Speak or write in English, Hindi, or Marathi. Route critical civic hazards straight to Rank 1 authorities and automate routine municipal repairs.",
    type: "website",
    images: [{ url: "/civic-action-hero.webp", width: 1376, height: 768, alt: "Municipal repair crew restoring neighborhood infrastructure" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${notoSans.variable} ${notoSansDevanagari.variable}`}
      style={{ colorScheme: "light" }}
    >
      <body
        className="font-sans text-base antialiased bg-[#F7F5F0] text-[#1F2937] overflow-x-clip selection:bg-[#0B2545]/15 selection:text-[#0B2545]"
      >
        <LanguageProvider>
          {children}
          <NetworkStatusBanner />
        </LanguageProvider>
      </body>
    </html>
  );
}
