"use client";

import React, { createContext, useContext, useEffect, useSyncExternalStore } from "react";

export type Locale = "en" | "hi" | "mr";
export type FontScale = "sm" | "md" | "lg";

interface Translations {
  portalName: string;
  portalSub: string;
  citizenPortal: string;
  officerPortal: string;
  fileComplaint: string;
  trackStatus: string;
  loginUser: string;
  registerUser: string;
  adminLogin: string;
  heroBadge: string;
  heroTitle: string;
  heroSubtitle: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  howItWorksTitle: string;
  howItWorksSub: string;
  step1Title: string;
  step1Desc: string;
  step2Title: string;
  step2Desc: string;
  step3Title: string;
  step3Desc: string;
  recentResolvedTitle: string;
  recentResolvedSub: string;
  dashboardTitle: string;
  dashboardSub: string;
  directFormLink: string;
  myGrievances: string;
  speakOrType: string;
  logout: string;
}

const DICTIONARY: Record<Locale, Translations> = {
  en: {
    portalName: "LokVani AI",
    portalSub: "Public Grievance Portal",
    citizenPortal: "Citizen Portal",
    officerPortal: "Officer Portal",
    fileComplaint: "File a Complaint",
    trackStatus: "My Complaints",
    loginUser: "Citizen Login",
    registerUser: "New Citizen Register",
    adminLogin: "Officer Login",
    heroBadge: "24×7 AI-Assisted Civic Helpdesk",
    heroTitle: "Report Local Civic Issues in Seconds",
    heroSubtitle:
      "Speak or type your complaint in English, Hindi, or Marathi. Our AI routes it to the right department and keeps you updated at every step.",
    heroPrimaryCta: "Report an Issue Now",
    heroSecondaryCta: "Citizen Login",
    howItWorksTitle: "Simple 3-Step Redressal for Every Citizen",
    howItWorksSub: "No confusing forms or office queues—just describe your issue naturally.",
    step1Title: "1. Speak or Type Your Issue",
    step1Desc: "Use simple everyday words or your microphone to share what happened and where.",
    step2Title: "2. Confirm Your Summary Card",
    step2Desc: "Review the category, urgency, and locality detected automatically before submitting.",
    step3Title: "3. Track Resolution Live",
    step3Desc: "Follow clear status updates from Pending to Resolved right on your dashboard.",
    recentResolvedTitle: "Recent Civic Issues Resolved",
    recentResolvedSub: "Real neighbourhood problems solved through transparent tracking.",
    dashboardTitle: "Citizen Helpdesk",
    dashboardSub: "File a new complaint with AI assistance or track your active tickets.",
    directFormLink: "Use Simple Form",
    myGrievances: "Your Submitted Complaints",
    speakOrType: "Type or use mic to describe your problem...",
    logout: "Logout",
  },
  hi: {
    portalName: "LokVani AI",
    portalSub: "जन शिकायत निवारण पोर्टल",
    citizenPortal: "नागरिक पोर्टल",
    officerPortal: "अधिकारी पोर्टल",
    fileComplaint: "शिकायत दर्ज करें",
    trackStatus: "मेरी शिकायतें",
    loginUser: "नागरिक लॉगिन",
    registerUser: "नया पंजीकरण",
    adminLogin: "अधिकारी लॉगिन",
    heroBadge: "24×7 AI नागरिक सहायता केंद्र",
    heroTitle: "कुछ सेकंड में अपनी स्थानीय शिकायत दर्ज करें",
    heroSubtitle:
      "अंग्रेज़ी, हिंदी या मराठी में बोलकर या लिखकर शिकायत बताएं। हमारा सिस्टम सही विभाग तक शिकायत पहुंचाता है और हर अपडेट दिखाता है।",
    heroPrimaryCta: "अभी शिकायत दर्ज करें",
    heroSecondaryCta: "नागरिक लॉगिन",
    howItWorksTitle: "हर नागरिक के लिए आसान 3-चरणीय समाधान",
    howItWorksSub: "कोई जटिल फॉर्म नहीं — बस अपनी समस्या सामान्य भाषा में बताएं।",
    step1Title: "1. बोलें या लिखें",
    step1Desc: "अपनी समस्या और स्थान को आसान शब्दों या माइक से बताएं।",
    step2Title: "2. सारांश की पुष्टि करें",
    step2Desc: "जमा करने से पहले श्रेणी, प्राथमिकता और क्षेत्र जांचें।",
    step3Title: "3. लाइव स्थिति देखें",
    step3Desc: "लंबित से लेकर समाधान तक हर अपडेट अपने डैशबोर्ड पर देखें।",
    recentResolvedTitle: "हाल ही में हल की गई समस्याएं",
    recentResolvedSub: "पारदर्शी ट्रैकिंग से हल हुए स्थानीय मुद्दे।",
    dashboardTitle: "नागरिक सहायता डैशबोर्ड",
    dashboardSub: "AI सहायक से नई शिकायत दर्ज करें या पुरानी शिकायतों की स्थिति देखें।",
    directFormLink: "सरल फॉर्म खोलें",
    myGrievances: "आपकी दर्ज शिकायतें",
    speakOrType: "अपनी समस्या लिखें या माइक का उपयोग करें...",
    logout: "लॉगआउट",
  },
  mr: {
    portalName: "LokVani AI",
    portalSub: "सार्वजनिक तक्रार निवारण पोर्टल",
    citizenPortal: "नागरिक पोर्टल",
    officerPortal: "अधिकारी पोर्टल",
    fileComplaint: "तक्रार नोंदवा",
    trackStatus: "माझ्या तक्रारी",
    loginUser: "नागरिक लॉगिन",
    registerUser: "नवीन नोंदणी",
    adminLogin: "अधिकारी लॉगिन",
    heroBadge: "24×7 AI नागरिक मदत केंद्र",
    heroTitle: "काही सेकंदात तुमची नागरी तक्रार नोंदवा",
    heroSubtitle:
      "इंग्रजी, हिंदी किंवा मराठीत बोलून किंवा लिहून तक्रार सांगा. आमची AI प्रणाली योग्य विभागाकडे तक्रार पाठवते आणि प्रत्येक अपडेट देते.",
    heroPrimaryCta: "आता तक्रार नोंदवा",
    heroSecondaryCta: "नागरिक लॉगिन",
    howItWorksTitle: "प्रत्येक नागरिकासाठी सोपे ३-टप्प्यांचे निवारण",
    howItWorksSub: "कोणतेही गुंतागुंतीचे फॉर्म नाहीत — फक्त तुमची समस्या सोप्या शब्दांत सांगा.",
    step1Title: "१. बोला किंवा लिहा",
    step1Desc: "तुमची समस्या आणि ठिकाण सोप्या शब्दांत किंवा माइक वापरून सांगा.",
    step2Title: "२. तपशील तपासा",
    step2Desc: "सबमिट करण्यापूर्वी विभाग, निकड आणि परिसर तपासा.",
    step3Title: "३. थेट स्थिती पहा",
    step3Desc: "प्रलंबितपासून निराकरणापर्यंत प्रत्येक अपडेट डॅशबोर्डवर पहा.",
    recentResolvedTitle: "अलीकडे सोडवलेल्या नागरी समस्या",
    recentResolvedSub: "पारदर्शक ट्रॅकिंगद्वारे सोडवलेले स्थानिक प्रश्न.",
    dashboardTitle: "नागरिक मदत डॅशबोर्ड",
    dashboardSub: "AI सहाय्यकाद्वारे नवीन तक्रार नोंदवा किंवा तुमच्या तक्रारींची स्थिती तपासा.",
    directFormLink: "सोपा फॉर्म वापरा",
    myGrievances: "तुमच्या नोंदवलेल्या तक्रारी",
    speakOrType: "तुमची समस्या लिहा किंवा माइक वापरा...",
    logout: "बाहेर पडा",
  },
};

interface LanguageContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  fontScale: FontScale;
  setFontScale: (scale: FontScale) => void;
  t: Translations;
}

const LanguageContext = createContext<LanguageContextValue>({
  locale: "en",
  setLocale: () => {},
  fontScale: "md",
  setFontScale: () => {},
  t: DICTIONARY.en,
});

const LOCALE_EVENT = "lokvani-locale-change";
const FONT_SCALE_EVENT = "lokvani-font-scale-change";
const FONT_SCALE_PX: Record<FontScale, string> = {
  sm: "14.5px",
  md: "16px",
  lg: "17.5px",
};

function subscribeLocale(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(LOCALE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(LOCALE_EVENT, onStoreChange);
  };
}

function getLocaleSnapshot(): Locale {
  const saved = localStorage.getItem("lokvani_locale");
  return saved === "hi" || saved === "mr" ? saved : "en";
}

function subscribeFontScale(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(FONT_SCALE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(FONT_SCALE_EVENT, onStoreChange);
  };
}

function getFontScaleSnapshot(): FontScale {
  const saved = localStorage.getItem("lokvani_font_scale");
  return saved === "sm" || saved === "lg" ? saved : "md";
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore<Locale>(
    subscribeLocale,
    getLocaleSnapshot,
    () => "en"
  );
  const fontScale = useSyncExternalStore<FontScale>(
    subscribeFontScale,
    getFontScaleSnapshot,
    () => "md"
  );

  useEffect(() => {
    document.documentElement.style.fontSize = FONT_SCALE_PX[fontScale];
  }, [fontScale]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = (next: Locale) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("lokvani_locale", next);
      window.dispatchEvent(new Event(LOCALE_EVENT));
    }
  };

  const setFontScale = (next: FontScale) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("lokvani_font_scale", next);
      window.dispatchEvent(new Event(FONT_SCALE_EVENT));
    }
  };

  return (
    <LanguageContext.Provider value={{ locale, setLocale, fontScale, setFontScale, t: DICTIONARY[locale] }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
