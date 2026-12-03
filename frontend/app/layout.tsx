import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { LanguageProvider } from "@/components/LanguageContext";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "SamadhanAI — AI-Powered Public Grievance Redressal & Authority Command",
  description:
    "3-tier AI civic grievance triage, citizen intake portal, and District Authority rank hierarchy command center.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" style={{ colorScheme: "light" }}>
      <body
        className={`${jakarta.variable} ${jetbrainsMono.variable} font-sans antialiased bg-[#F8FAFC] text-slate-900 selection:bg-indigo-600/15 selection:text-indigo-700`}
      >
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
