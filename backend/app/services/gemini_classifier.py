import re
import json
import os
from dotenv import load_dotenv
from google import genai

load_dotenv()

_api_key = os.getenv("GEMINI_API_KEY")
client = genai.Client(api_key=_api_key) if _api_key else None
MODEL_ID = "gemini-2.5-flash"


def classify_grievance(problem: str):
    """
    Uses Gemini AI to classify a grievance into category, priority, and region.
    Returns a clean JSON dict that the frontend can parse directly.
    """
    prompt = f"""
    You are a grievance classification assistant for a government system.
    Classify the following grievance and return only a JSON object.

    Required JSON format:
    {{
      "category": "One of [Water, Electricity, Roads, Waste, Health, Law & Order, Other]",
      "priority": "High / Medium / Low",
      "region": "City or District name (if mentioned, else 'Unknown')"
    }}

    Grievance: "{problem}"
    """

    try:
        if client is None:
            raise RuntimeError("GEMINI_API_KEY is not configured")

        response = client.models.generate_content(
            model=MODEL_ID,
            contents=prompt,
        )
        text = (response.text or "").strip()

        # Remove markdown formatting like ```json ... ```
        text = re.sub(r"^```(?:json)?", "", text)
        text = re.sub(r"```$", "", text)
        text = text.strip()

        # Parse JSON safely
        return json.loads(text)

    except Exception as e:
        print("Gemini classification error:", e)
        return {
            "category": "Other",
            "priority": "Medium",
            "region": "Unknown",
        }
