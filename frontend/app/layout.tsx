import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { LanguageProvider } from "@/components/LanguageContext";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SamadhanAI — Civic Grievance Redressal & District Authority Command",
  description:
    "Public grievance intake, three tier AI routing, Rank 1 District Authority evaluation, and transparent neighborhood resolution.",
  openGraph: {
    title: "SamadhanAI — Civic Grievance Redressal & District Authority Command",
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
        className={`${geistSans.variable} ${geistMono.variable} font-sans text-base antialiased bg-[#FAFAFA] text-[#18181B] selection:bg-[#1D4ED8]/15 selection:text-[#1D4ED8]`}
      >
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
