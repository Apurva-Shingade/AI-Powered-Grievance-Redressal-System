from app.services.gemini_service import generate_solution
from app.services.triage_service import classify_grievance


def process_grievance(problem_text: str):
    """Compatibility entry point for callers using the original NLP pipeline."""
    triage = classify_grievance(problem_text)
    return {
        "description": problem_text.strip(),
        "category": triage["category"],
        "priority": triage["priority"],
        "region": triage["region"],
        "latitude": None,
        "longitude": None,
        "solution": generate_solution(
            triage["title"],
            problem_text,
            triage["category"],
        ),
    }
