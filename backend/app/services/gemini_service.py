import os

from dotenv import load_dotenv

load_dotenv()


def generate_solution(title: str, description: str = "", category: str = "General") -> str:
    """Generate a draft field plan, with a local fallback when Gemini is not configured."""
    fallback = (
        f"{category} staff should verify the reported issue and location, document their findings, "
        "and recommend an appropriate remedy for human approval. Sensitive cases require District "
        "Authority oversight and must not be closed automatically."
    )
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return fallback

    prompt = f"""Draft a short decision-support plan for a government grievance.
Do not decide that the report is false, reject it, or close it. Do not claim that
field work has happened. For sensitive health or public-safety reports, require
human District Authority review. Suggest verification steps and a possible remedy.

Category: {category}
Title: {title}
Description: {description}
"""
    try:
        import google.generativeai as genai

        genai.configure(api_key=api_key)
        model = genai.GenerativeModel(os.getenv("GEMINI_MODEL", "gemini-2.5-flash"))
        response = model.generate_content(prompt, request_options={"timeout": 8})
        generated = (response.text or "").strip()
        return generated[:4000] if generated else fallback
    except Exception:
        return fallback
