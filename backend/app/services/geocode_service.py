import json
import urllib.parse
import urllib.request

def get_location(location_text: str):
    """Resolve location text to coordinates using free OpenStreetMap Nominatim, with safe fallback."""
    if not location_text or not location_text.strip():
        return {"lat": 19.1692, "lng": 77.3197, "formatted": "Nanded, Maharashtra, India"}

    try:
        query = urllib.parse.quote(f"{location_text}, India")
        url = f"https://nominatim.openstreetmap.org/search?q={query}&format=json&limit=1"
        req = urllib.request.Request(url, headers={"User-Agent": "HackFusion-Grievance-App/1.0"})
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if data:
                return {
                    "lat": float(data[0]["lat"]),
                    "lng": float(data[0]["lon"]),
                    "formatted": data[0].get("display_name", location_text),
                }
    except Exception:
        pass

    return {"lat": 19.1692, "lng": 77.3197, "formatted": location_text}