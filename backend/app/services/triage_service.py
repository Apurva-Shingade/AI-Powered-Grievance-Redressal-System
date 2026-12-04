import re
from typing import Any, Iterable, Optional

from app.services.authority_service import DEFAULT_AUTHORITIES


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
    "रुग्णालय",
    "ऑक्सीजन",
    "ऑक्सिजन",
    "आईसीयू",
    "मरीज",
    "रुग्ण",
    "ज़हरीला",
    "जहरीला",
    "रासायनिक",
    "दूषित",
    "आग",
    "गैस रिसाव",
    "गॅस गळती",
    "धमाका",
    "स्फोट",
    "करंट",
    "वीज धक्का",
    "सीवेज",
    "भ्रष्टाचार",
    "रिश्वत",
    "लाच",
    "आपातकाल",
    "बाढ़",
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
    "पाणी",
    "पानी",
    "नल",
    "पाइप",
    "नाली",
    "गटार",
    "कचरा",
    "सफाई",
    "शौचालय",
    "बत्ती",
    "बिजली",
    "विद्युत",
    "पथदिवे",
    "रस्ता",
    "खड्डा",
    "पाणीपुरवठा",
    "शाळा",
)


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
    """Apply the SamadhanAI three-tier triage rules without rejecting or closing cases."""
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
        if any(word in lower for word in ("hospital", "oxygen", "patient", "icu", "health", "अस्पताल", "रुग्णालय", "ऑक्सीजन", "ऑक्सिजन", "मरीज", "रुग्ण")):
            category = "Hospital Negligence & Health"
        elif any(word in lower for word in ("fire", "spark", "gas", "wire", "electrocution", "आग", "गैस रिसाव", "गॅस गळती", "करंट", "वीज धक्का")):
            category = "Fire & Electrical Hazard"
        elif any(word in lower for word in ("water", "contamin", "chemical", "toxic", "poison", "पानी", "पाणी", "दूषित", "रासायनिक", "जहरीला", "ज़हरीला")):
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
    if any(word in lower for word in ("garbage", "waste", "sanitation", "toilet", "trash", "कचरा", "सफाई", "शौचालय")):
        category, target_id = "Sanitation & Solid Waste", "auth-sanitation"
    elif any(word in lower for word in ("water", "drain", "sewer", "pipeline", "tap", "leak", "पानी", "पाणी", "नल", "पाइप", "नाली", "गटार", "पाणीपुरवठा")):
        category, target_id = "Water Supply & Drainage", "auth-water"
    elif any(word in lower for word in ("streetlight", "light", "electric", "power", "feeder", "बत्ती", "बिजली", "विद्युत", "पथदिवे")):
        category, target_id = "Streetlights & Grid Maintenance", "auth-msedcl"
    elif any(word in lower for word in ("pothole", "road", "traffic", "bridge", "सड़क", "सडक", "रास्ता", "रस्ता", "खड्डा", "पुल")):
        category, target_id = "Roads & Civil Patchwork", "auth-pwd"
    elif any(word in lower for word in ("hospital", "health", "अस्पताल", "रुग्णालय", "शाळा")):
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

