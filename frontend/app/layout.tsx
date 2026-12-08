import type { Metadata, Viewport } from "next";
import "./globals.css";
import { LanguageProvider } from "@/components/LanguageContext";
import NetworkStatusBanner from "@/components/NetworkStatusBanner";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#FAFAFA",
};

export const metadata: Metadata = {
<<<<<<< Updated upstream
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "SamadhanAI — Civic Grievance Redressal & District Authority Command",
=======
  title: "LokvaniAi — Civic Grievance Redressal & District Authority Command",
>>>>>>> Stashed changes
  description:
    "Public grievance intake, three tier AI routing, Rank 1 District Authority evaluation, and transparent neighborhood resolution.",
  openGraph: {
    title: "LokvaniAi — Civic Grievance Redressal & District Authority Command",
    description:
      "Speak or write in English, Hindi, or Marathi. Route critical civic hazards straight to Rank 1 authorities and automate routine municipal repairs.",
    type: "website",
    images: [{ url: "/civic-action-hero.jpg", width: 1408, height: 768, alt: "Municipal repair crew restoring neighborhood infrastructure" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" style={{ colorScheme: "light" }}>
      <body
        className="font-sans text-base antialiased bg-[#FAFAFA] text-[#18181B] overflow-x-clip selection:bg-[#1D4ED8]/15 selection:text-[#1D4ED8]"
      >
        <LanguageProvider>
          {children}
          <NetworkStatusBanner />
        </LanguageProvider>
      </body>
    </html>
  );
}
