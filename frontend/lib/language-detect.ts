import type { Locale } from "@/components/LanguageContext";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

const MARATHI_CUES = [
  "ळ",
  "आहे",
  "आहेत",
  "नाही",
  "नाहीत",
  "नाहीये",
  "येथे",
  "इथे",
  "जवळ",
  "चौकाजवळ",
  "प्रभाग",
  "तक्रार",
  "पाणी",
  "पाण्या",
  "गळती",
  "गळत",
  "गटार",
  "रस्ता",
  "रस्त्या",
  "खड्डा",
  "खड्डे",
  "कचरा",
  "कचऱ्याची",
  "कचऱ्याचे",
  "आमच्या",
  "माझ्या",
  "माझी",
  "तुमची",
  "तुमच्या",
  "कृपया",
  "झाले",
  "झाला",
  "झाली",
  "झालाय",
  "सांगा",
  "पथदिवे",
  "सांडपाणी",
  "दुर्गंधीयुक्त",
  "दुर्गंधी",
  "पाणीपुरवठा",
  "फुटली",
  "फुटला",
  "तुटली",
  "तुंबली",
  "घाण",
  "लवकर",
  "करा",
  "दुरुस्त",
  "चाचणी",
];

const HINDI_CUES = [
  "है",
  "हैं",
  "नहीं",
  "यहाँ",
  "यहा",
  "वहाँ",
  "पास",
  "शिकायत",
  "पानी",
  "सड़क",
  "सडक",
  "गड्ढा",
  "गड्ढे",
  "लीकेज",
  "समस्या",
  "पिछले",
  "मेरी",
  "मेरे",
  "हमारी",
  "हमारे",
  "रही",
  "रहा",
  "रहे",
  "गया",
  "गई",
  "गये",
  "हुई",
  "हुआ",
  "बताएं",
  "अस्पताल",
  "बिजली",
  "गंदा",
  "गंदगी",
  "नाली",
  "कृपया",
  "करें",
  "जल्दी",
  "तुरंत",
  "मोहल्ले",
  "इलाके",
  "खराब",
  "टूटी",
];

const ROMAN_MARATHI_CUES = [
  "aahe", "ahe", "aahet", "ahet", "nahi", "nahiye", "zala", "zali", "zale", "zalay",
  "rasta", "rastyavar", "rastyavr", "khadda", "khadde", "gatar", "paani", "pani",
  "futli", "futla", "tutli", "tumbli", "galti", "galat", "takrar", "amchya", "majhya",
  "jawal", "javal", "chowk", "prabhag", "pathdive", "lavkar", "durust", "durgandhi",
  "vr", "varil", "vril", "madhe", "davakhana", "andhar", "aani",
];

const ROMAN_HINDI_CUES = [
  "hai", "hain", "nhi", "nahi", "raha", "rahi", "rahe", "gaya", "gayi", "gaye",
  "sadak", "gaddha", "gaddhe", "nali", "naali", "bijli", "batti", "paani", "pani",
  "shikayat", "mohalle", "ilaake", "gali", "hamare", "mere", "samasya", "tooti",
  "toota", "phoot", "futi", "bahut", "jaldi", "turant", "pichhle", "ganda",
  "gandagi", "badboo", "aspatal", "dawakhana", "kharab",
];

export const LOCALE_META: Record<
  Locale,
  {
    code: Locale;
    bcp47: "en-IN" | "hi-IN" | "mr-IN";
    nativeLabel: string;
    shortBadge: string;
    sampleButtonLabel: string;
    sampleText: string;
    speakButtonLabel: string;
    listeningLabel: string;
    placeholder: string;
    sampleAppliedFeedback: string;
  }
> = {
  en: {
    code: "en",
    bcp47: "en-IN",
    nativeLabel: "English",
    shortBadge: "EN",
    sampleButtonLabel: "English Sample",
    sampleText:
      "Drinking water pipeline near Vazirabad Main Chowk is leaking sewage contamination since morning.",
    speakButtonLabel: "Speak in English",
    listeningLabel: "Listening in English (en-IN)…",
    placeholder:
      "Describe the civic problem, landmark, or urgency in English, हिंदी, or मराठी — or tap Speak to dictate live…",
    sampleAppliedFeedback:
      "Loaded English sample complaint. Capture your GPS location below and run AI Triage when ready.",
  },
  hi: {
    code: "hi",
    bcp47: "hi-IN",
    nativeLabel: "हिंदी",
    shortBadge: "हिंदी",
    sampleButtonLabel: "हिंदी नमूना",
    sampleText:
      "सिविल अस्पताल रोड पर पिछले दो दिनों से कचरा और पानी की पाइपलाइन लीकेज की गंभीर समस्या है।",
    speakButtonLabel: "हिंदी में बोलें",
    listeningLabel: "हिंदी में सुन रहे हैं (hi-IN)…",
    placeholder:
      "अपनी समस्या, वार्ड या पास का स्थान हिंदी में लिखें या 'हिंदी में बोलें' पर क्लिक करके सीधे बोलें…",
    sampleAppliedFeedback:
      "हिंदी नमूना शिकायत भर दी गई है। कृपया नीचे अपना वर्तमान GPS स्थान चुनें और AI जांच चलाएं।",
  },
  mr: {
    code: "mr",
    bcp47: "mr-IN",
    nativeLabel: "मराठी",
    shortBadge: "मराठी",
    sampleButtonLabel: "मराठी नमूना",
    sampleText:
      "वजिराबाद चौकाजवळ पिण्याच्या पाण्याच्या पाइपलाइनमधून दुर्गंधीयुक्त पाणी गळती होत आहे.",
    speakButtonLabel: "मराठीत बोला",
    listeningLabel: "मराठीत ऐकत आहोत (mr-IN)…",
    placeholder:
      "तुमची तक्रार, परिसर किंवा खूण मराठीत लिहा किंवा 'मराठीत बोला' वर क्लिक करून थेट बोला…",
    sampleAppliedFeedback:
      "मराठी नमूना तक्रार भरली आहे. कृपया खाली तुमचे सध्याचे GPS ठिकाण नोंदवा आणि AI तपासणी करा.",
  },
};

export function toBcp47Locale(locale: Locale): "en-IN" | "hi-IN" | "mr-IN" {
  return LOCALE_META[locale].bcp47;
}

export function hasDevanagariScript(text: string): boolean {
  return DEVANAGARI_RE.test(text || "");
}

/**
 * Detect complaint language (`en` | `hi` | `mr`), automatically identifying
 * Devanagari text and distinguishing Marathi vs Hindi cues cleanly.
 */
export function detectLanguageFromText(text: string, preferredLocale: Locale = "en"): Locale {
  const cleaned = (text || "").trim();
  if (!cleaned) return preferredLocale;

  if (DEVANAGARI_RE.test(cleaned)) {
    const lowered = cleaned.toLowerCase();
    let mrScore = lowered.includes("ळ") ? 2 : 0;
    let hiScore = 0;

    for (const cue of MARATHI_CUES) {
      if (lowered.includes(cue)) mrScore += 1;
    }
    for (const cue of HINDI_CUES) {
      if (lowered.includes(cue)) hiScore += 1;
    }

    if (mrScore > hiScore) return "mr";
    if (hiScore > mrScore) return "hi";
    return preferredLocale === "hi" || preferredLocale === "mr" ? preferredLocale : "hi";
  }

  const words = new Set(cleaned.toLowerCase().match(/[a-z]+/g) || []);
  let mrRoman = 0;
  let hiRoman = 0;
  for (const cue of ROMAN_MARATHI_CUES) {
    if (words.has(cue)) mrRoman += 1;
  }
  for (const cue of ROMAN_HINDI_CUES) {
    if (words.has(cue)) hiRoman += 1;
  }
  if (mrRoman >= 2 && mrRoman > hiRoman) return "mr";
  if (hiRoman >= 2 && hiRoman > mrRoman) return "hi";

  return preferredLocale;
}

/** Pick the cleanest browser SpeechSynthesis voice matching `hi-IN` / `mr-IN` / `en-IN`. */
export function pickSpeechVoice(
  voices: SpeechSynthesisVoice[],
  bcp47: "en-IN" | "hi-IN" | "mr-IN"
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const targetLower = bcp47.toLowerCase();
  const langPrefix = targetLower.split("-")[0];

  return (
    voices.find((v) => v.lang.toLowerCase() === targetLower) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(`${langPrefix}-`)) ||
    voices.find((v) => v.lang.toLowerCase() === langPrefix) ||
    (langPrefix === "mr"
      ? voices.find((v) => v.lang.toLowerCase().startsWith("hi")) || null
      : null)
  );
}
