from app.services.triage_service import classify_grievance as _classify_grievance


def classify_grievance_text(problem: str, authorities=None, region=None) -> dict:
    """Compatibility wrapper for the deterministic, safety-first triage service."""
    return _classify_grievance(problem, authorities=authorities, region=region)


# Kept for callers that imported the original service function.
classify_grievance = classify_grievance_text
