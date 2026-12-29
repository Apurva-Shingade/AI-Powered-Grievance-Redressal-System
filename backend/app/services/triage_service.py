import re
from typing import Any, Iterable, Literal, Optional

from app.services.authority_service import DEFAULT_AUTHORITIES


_DEVANAGARI_RE = re.compile(r"[\u0900-\u097f]")

_MARATHI_CUES = (
    "ळ",
    "आहे",
    "आहेत",
    "नाही",
    "नाहीत",
    "येथे",
    "इथे",
    "जवळ",
    "चौकाजवळ",
    "प्रभाग",
    "तक्रार",
    "पाणी",
    "गळती",
    "गटार",
    "रस्ता",
    "खड्डा",
    "खड्डे",
    "कचरा",
    "कचऱ्याची",
    "आमच्या",
    "माझी",
    "तुमची",
    "तुमच्या",
    "कृपया",
    "झाले",
    "सांगा",
    "पथदिवे",
    "सांडपाणी",
    "दुर्गंधीयुक्त",
    "पाणीपुरवठा",
)

_HINDI_CUES = (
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
    "गड्ढा",
    "गड्ढे",
    "लीकेज",
    "समस्या",
    "पिछले",
    "मेरी",
    "हमारी",
    "रही",
    "रहा",
    "रहे",
    "गया",
    "गई",
    "बताएं",
    "अस्पताल",
    "बिजली",
    "गंदा",
    "नाली",
)

SENSITIVE_KEYWORDS = (
    "hospital",
    "negligence",
    "oxygen",
    "icu",
    "patient",
    "contamination",
    "toxic",
    "chemical",
    "poison",
    "fire",
    "explosion",
    "gas leak",
    "collapse",
    "live wire",
    "electrocution",
    "sparking",
    "sewage in drinking",
    "vomiting",
    "bribe",
    "corruption",
    "emergency",
    "unsafe",
    "bridge crack",
    "flooded",
    "अस्पताल",
    "दवाखाना",
    "रुग्णालय",
    "डॉक्टर",
    "ऑक्सीजन",
    "ऑक्सिजन",
    "आईसीयू",
    "मरीज",
    "रुग्ण",
    "ज़हरीला",
    "जहरीला",
    "विषारी",
    "रासायनिक",
    "दूषित",
    "दुर्गंधीयुक्त",
    "आग",
    "शॉर्ट सर्किट",
    "गैस रिसाव",
    "गॅस गळती",
    "धमाका",
    "स्फोट",
    "करंट",
    "वीज धक्का",
    "सीवेज",
    "सांडपाणी",
    "भ्रष्टाचार",
    "रिश्वत",
    "लाच",
    "आपातकाल",
    "तातडी",
    "बाढ़",
    "पूर",
)

INVALID_KEYWORDS = (
    "asdf",
    "qwerty",
    "testing",
    "test check",
    "pocket press",
    "accidental",
    "mic check",
    "hello world",
    "12345",
    "nothing",
    "spam",
    "lol",
    "haha",
    "माइक टेस्ट",
    "चाचणी",
)

ACTIONABLE_KEYWORDS = (
    "road",
    "pothole",
    "traffic",
    "bridge",
    "garbage",
    "waste",
    "sanitation",
    "toilet",
    "trash",
    "water",
    "drain",
    "sewer",
    "pipeline",
    "streetlight",
    "light",
    "electric",
    "power",
    "feeder",
    "hospital",
    "health",
    "school",
    "public service",
    "civic",
    "municipal",
    "ward",
    "tap",
    "leak",
    "सड़क",
    "सडक",
    "रास्ता",
    "गड्ढा",
    "गड्ढे",
    "पाणी",
    "पानी",
    "नल",
    "पाइप",
    "पाइपलाइन",
    "पाईपलाईन",
    "लीकेज",
    "गळती",
    "नाली",
    "नाला",
    "गटार",
    "सीवर",
    "कचरा",
    "कचऱ्याची",
    "सफाई",
    "स्वच्छता",
    "शौचालय",
    "बत्ती",
    "स्ट्रीट लाईट",
    "स्ट्रीट लाइट",
    "बिजली",
    "विद्युत",
    "वीज",
    "अंधेरा",
    "अंधार",
    "पथदिवे",
    "रस्ता",
    "खड्डा",
    "खड्डे",
    "पाणीपुरवठा",
    "शाळा",
    "दवाखाना",
    "तक्रार",
    "शिकायत",
)

CATEGORY_TRANSLATIONS: dict[str, dict[str, str]] = {
    "Hospital Negligence & Health": {
        "hi": "अस्पताल लापरवाही एवं स्वास्थ्य सेवाएं",
        "mr": "रुग्णालय निष्काळजीपणा व आरोग्य सेवा",
    },
    "Fire & Electrical Hazard": {
        "hi": "अग्नि एवं विद्युत खतरा",
        "mr": "आग आणि विद्युत धोका",
    },
    "Water Contamination Emergency": {
        "hi": "दूषित पेयजल आपातकाल",
        "mr": "दूषित पिण्याचे पाणी आणीबाणी",
    },
    "Structural Safety Hazard": {
        "hi": "संरचनात्मक सुरक्षा खतरा",
        "mr": "बांधकाम सुरक्षा धोका",
    },
    "Critical Civic Escalation": {
        "hi": "अत्यावश्यक नागरिक शिकायत",
        "mr": "तातडीची नागरी तक्रार",
    },
    "Needs Manual Review": {
        "hi": "जिला अधिकारी समीक्षा आवश्यक",
        "mr": "जिल्हा अधिकारी पुनरावलोकन आवश्यक",
    },
    "Sanitation & Solid Waste": {
        "hi": "स्वच्छता एवं ठोस अपशिष्ट प्रबंधन",
        "mr": "स्वच्छता व घनकचरा व्यवस्थापन",
    },
    "Water Supply & Drainage": {
        "hi": "पेयजल आपूर्ति एवं जल निकासी",
        "mr": "पाणीपुरवठा व निचरा प्रणाली",
    },
    "Streetlights & Grid Maintenance": {
        "hi": "स्ट्रीट लाइट एवं विद्युत रखरखाव",
        "mr": "पथदिवे व विद्युत देखभाल",
    },
    "Roads & Civil Patchwork": {
        "hi": "सड़क एवं सिविल मरम्मत",
        "mr": "रस्ते व नागरी दुरुस्ती",
    },
    "Health Services": {
        "hi": "जन स्वास्थ्य सेवाएं",
        "mr": "सार्वजनिक आरोग्य सेवा",
    },
    "Municipal Civic Maintenance": {
        "hi": "नगरपालिका नागरिक रखरखाव",
        "mr": "महापालिका नागरी देखभाल",
    },
}


def detect_language(text: str, explicit_language: Optional[str] = None) -> Literal["en", "hi", "mr"]:
    """Detect English, Hindi, or Marathi from Devanagari Unicode cues plus explicit preference."""
    raw = (text or "").strip()
    pref = explicit_language if explicit_language in {"en", "hi", "mr"} else "en"
    if not raw:
        return pref  # type: ignore[return-value]

    if _DEVANAGARI_RE.search(raw):
        lowered = raw.casefold()
        mr_score = sum(1 for cue in _MARATHI_CUES if cue in lowered)
        if "ळ" in lowered:
            mr_score += 2
        hi_score = sum(1 for cue in _HINDI_CUES if cue in lowered)
        if mr_score > hi_score:
            return "mr"
        if hi_score > mr_score:
            return "hi"
        return pref if pref in {"hi", "mr"} else "hi"

    return pref  # type: ignore[return-value]


def localize_triage_result(triage: dict, language: str) -> dict[str, str]:
    """Build localized category, reasoning, and action summaries for Hindi/Marathi UI & TTS."""
    lang = language if language in {"en", "hi", "mr"} else "en"
    category = str(triage.get("category") or "Municipal Civic Maintenance")
    if lang == "en":
        return {
            "detected_language": "en",
            "localized_category": category,
            "localized_reasoning": str(triage.get("aiReasoning") or ""),
            "localized_action_plan": str(triage.get("actionPlan") or ""),
        }

    loc_cat = CATEGORY_TRANSLATIONS.get(category, {}).get(lang, category)
    tier = str(triage.get("tier") or "TYPE_3_INVALID")
    if lang == "hi":
        if tier == "TYPE_1_SENSITIVE":
            reasoning = f"सार्वजनिक सुरक्षा या स्वास्थ्य से जुड़ा संवेदनशील संकेत पहचाना गया है ({loc_cat})। इस शिकायत को मानवीय जांच के लिए जिला अधिकारी (रैंक #1) को भेजा जाएगा।"
            plan = "जमा करने के बाद जिला प्राधिकारी तुरंत स्थान और रिपोर्ट का सत्यापन करेंगे।"
        elif tier == "TYPE_2_AUTOMATED":
            reasoning = f"नियमित नागरिक समस्या '{loc_cat}' श्रेणी से मेल खाती है। जमा करने के बाद संबंधित विभाग को कार्य आदेश जारी किया जाएगा।"
            plan = "जमा करने के तुरंत बाद स्थानीय विभाग को स्वचालित कार्य आदेश भेजा जाएगा।"
        else:
            reasoning = "शिकायत का विवरण संक्षिप्त या अस्पष्ट है। इसे बिना अस्वीकार किए जिला समीक्षा कतार में रखा जाएगा।"
            plan = "कृपया अधिक विवरण या स्थान जोड़ें ताकि अधिकारी उचित कार्रवाई कर सकें।"
        return {
            "detected_language": "hi",
            "localized_category": loc_cat,
            "localized_reasoning": reasoning,
            "localized_action_plan": plan,
        }

    if tier == "TYPE_1_SENSITIVE":
        reasoning = f"सार्वजनिक सुरक्षितता किंवा आरोग्याशी संबंधित संवेदनशील संकेत ओळखला आहे ({loc_cat}). ही तक्रार मानवी तपासणीसाठी जिल्हाधिकाऱ्यांकडे (रँक #1) पाठवली जाईल."
        plan = "सबमिट केल्यानंतर जिल्हा प्रशासन तात्काळ ठिकाण व तक्रारीची पडताळणी करेल."
    elif tier == "TYPE_2_AUTOMATED":
        reasoning = f"नियमित नागरी समस्या '{loc_cat}' वर्गाशी जुळते. सबमिट केल्यानंतर संबंधित विभागाला थेट कार्य आदेश (Work Order) दिला जाईल."
        plan = "सबमिट होताच स्थानिक क्षेत्रीय पथकाला स्वयंचलित कार्य आदेश जारी केला जाईल."
    else:
        reasoning = "तक्रारीचा तपशील अपुरा किंवा अस्पष्ट वाटतो. तक्रार फेटाळली जाणार नाही; ती जिल्हा अधिकाऱ्यांच्या पुनरावलोकनासाठी राहील."
        plan = "कृपया समस्येचा अधिक स्पष्ट तपशील किंवा ठिकाण जोडा."
    return {
        "detected_language": "mr",
        "localized_category": loc_cat,
        "localized_reasoning": reasoning,
        "localized_action_plan": plan,
    }


def _value(authority: Any, key: str, default: Any = None) -> Any:
    if isinstance(authority, dict):
        return authority.get(key, default)
    return getattr(authority, key, default)


def _authority(authorities: Iterable[Any], authority_id: str) -> Any:
    return next((a for a in authorities if _value(a, "id") == authority_id), None)


def _region_from_text(text: str) -> str:
    match = re.search(r"\b(?:in|at|near|around)\s+([^,.;\n]{2,80})", text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return "Nanded" if "nanded" in text.casefold() else "Unknown"


def _title(text: str) -> str:
    cleaned = " ".join(text.split())
    return cleaned[:74].rstrip() + ("…" if len(cleaned) > 74 else "")


def classify_grievance(
    problem: str,
    authorities: Optional[Iterable[Any]] = None,
    region: Optional[str] = None,
) -> dict:
    """Apply the LokVani AI three-tier triage rules without rejecting or closing cases."""
    text = " ".join((problem or "").strip().split())
    lower = text.casefold()
    authority_list = list(authorities or DEFAULT_AUTHORITIES)
    district = next(
        (a for a in authority_list if _value(a, "is_apex", False)),
        _authority(authority_list, "auth-district-collector"),
    )
    district_id = _value(district, "id", "auth-district-collector")
    district_sla = int(_value(district, "sla_hours", 6))

    # A safety signal always outranks accidental or low-confidence wording.
    sensitive = any(keyword in lower for keyword in SENSITIVE_KEYWORDS)
    if sensitive:
        if any(word in lower for word in ("hospital", "oxygen", "patient", "icu", "health", "अस्पताल", "दवाखाना", "रुग्णालय", "डॉक्टर", "ऑक्सीजन", "ऑक्सिजन", "मरीज", "रुग्ण")):
            category = "Hospital Negligence & Health"
        elif any(word in lower for word in ("fire", "spark", "gas", "wire", "electrocution", "आग", "शॉर्ट सर्किट", "गैस रिसाव", "गॅस गळती", "करंट", "वीज धक्का")):
            category = "Fire & Electrical Hazard"
        elif any(word in lower for word in ("water", "contamin", "chemical", "toxic", "poison", "पानी", "पाणी", "दूषित", "दुर्गंधीयुक्त", "रासायनिक", "जहरीला", "ज़हरीला", "विषारी")):
            category = "Water Contamination Emergency"
        elif any(word in lower for word in ("collapse", "crack", "bridge", "ढह", "पुल", "खड्डा")):
            category = "Structural Safety Hazard"
        else:
            category = "Critical Civic Escalation"
        return {
            "tier": "TYPE_1_SENSITIVE",
            "tierLabel": "Type 1 · Sensitive Escalation",
            "category": category,
            "priority": "Critical",
            "region": region or _region_from_text(text),
            "status": "Escalated to Rank #1",
            "suggestedAuthorityId": district_id,
            "aiReasoning": "A public-safety, health, or institutional-risk signal was detected. The grievance is escalated to the District Authority for human evaluation.",
            "confidence": 97.4,
            "actionPlan": "District Authority review is required. Verify the report and coordinates, then transfer it to the responsible Tahsil or Local Body.",
            "slaEta": f"{district_sla}h Mandatory Evaluation",
            "title": _title(text),
        }

    letters_only = re.sub(r"[^a-z\u0900-\u097f]", "", lower)
    invalid = (
        len(text) < 12
        or len(letters_only) < 8
        or any(keyword in lower for keyword in INVALID_KEYWORDS)
        or bool(letters_only and re.fullmatch(r"(.)\1{4,}", letters_only))
    )
    actionable = any(keyword in lower for keyword in ACTIONABLE_KEYWORDS)

    if invalid or not actionable:
        reason = (
            "The text appears incomplete or test-like. It remains in the District Authority review queue so a human can assess it; no rejection or archive action was taken."
            if invalid
            else "No confident civic service category was found. The grievance remains in the District Authority review queue for human assessment."
        )
        return {
            "tier": "TYPE_3_INVALID",
            "tierLabel": "Type 3 · Manual Review Required",
            "category": "Needs Manual Review",
            "priority": "None",
            "region": region or _region_from_text(text),
            "status": "Pending",
            "suggestedAuthorityId": district_id,
            "aiReasoning": reason,
            "confidence": 70.0 if invalid else 56.0,
            "actionPlan": "No automatic rejection or dispatch. District staff should review the description and request clarification if needed.",
            "slaEta": f"{district_sla}h Initial Review",
            "title": _title(text),
        }

    category = "Municipal Civic Maintenance"
    target_id = "auth-pwd"
    if any(word in lower for word in ("garbage", "waste", "sanitation", "toilet", "trash", "कचरा", "कचऱ्याची", "सफाई", "स्वच्छता", "शौचालय")):
        category, target_id = "Sanitation & Solid Waste", "auth-sanitation"
    elif any(word in lower for word in ("water", "drain", "sewer", "pipeline", "tap", "leak", "पानी", "पाणी", "नल", "पाइप", "पाइपलाइन", "पाईपलाईन", "लीकेज", "गळती", "नाली", "नाला", "गटार", "सीवर", "पाणीपुरवठा")):
        category, target_id = "Water Supply & Drainage", "auth-water"
    elif any(word in lower for word in ("streetlight", "light", "electric", "power", "feeder", "बत्ती", "स्ट्रीट लाईट", "स्ट्रीट लाइट", "बिजली", "विद्युत", "वीज", "अंधेरा", "अंधार", "पथदिवे")):
        category, target_id = "Streetlights & Grid Maintenance", "auth-msedcl"
    elif any(word in lower for word in ("pothole", "road", "traffic", "bridge", "सड़क", "सडक", "रास्ता", "रस्ता", "खड्डा", "खड्डे", "गड्ढा", "गड्ढे", "पुल")):
        category, target_id = "Roads & Civil Patchwork", "auth-pwd"
    elif any(word in lower for word in ("hospital", "health", "अस्पताल", "दवाखाना", "रुग्णालय", "शाळा")):
        category, target_id = "Health Services", "auth-health"

    target = _authority(authority_list, target_id)
    if target is None or not _value(target, "active", True):
        target = _authority(authority_list, "auth-tahsil-nanded") or district
    target_id = _value(target, "id", district_id)
    target_name = _value(target, "name", "District Authority")
    target_sla = int(_value(target, "sla_hours", district_sla))
    priority = "High" if any(word in lower for word in ("no water", "several days", "days", "urgent", "कई दिन", "अनेक दिवस")) else "Medium"

    return {
        "tier": "TYPE_2_AUTOMATED",
        "tierLabel": "Type 2 · Routine Civic Action",
        "category": category,
        "priority": priority,
        "region": region or _region_from_text(text),
        "status": "AI Auto-Dispatched",
        "suggestedAuthorityId": target_id,
        "aiReasoning": f"Routine civic issue matched the {category} service category. A work order is proposed for {target_name}; it is created only after the citizen submits the grievance.",
        "confidence": 94.6,
        "actionPlan": f"After submission, create a work order for {target_name} under its {target_sla}h service target.",
        "slaEta": f"{target_sla}h Local Body SLA",
        "title": _title(text),
    }
