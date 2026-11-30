import os
from google import genai
from dotenv import load_dotenv

load_dotenv()

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
MODEL_ID = "gemini-2.5-flash"

def generate_solution(title: str, description: str = "", category: str = "General") -> str:
    prompt = f"""You are a municipal grievance redressal assistant.
Analyze this citizen complaint and provide a concise, actionable resolution plan for the assigned department officer.

Category: {category}
Title: {title}
Description: {description}

Provide:
1. Root cause & immediate verification step
2. Recommended field action
3. Estimated resolution timeline
"""
    try:
        response = client.models.generate_content(
            model=MODEL_ID,
            contents=prompt,
        )
        return response.text.strip()
    except Exception as e:
        return f"Assigned to {category} team for manual review. (AI fallback: {str(e)})"