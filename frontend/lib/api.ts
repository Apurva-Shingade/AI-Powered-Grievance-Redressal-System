import axios from "axios";

const api = axios.create({
  // Ensure this matches your FastAPI backend URL (check port 8000 vs 8080)
  baseURL: process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000",
});

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") { // Ensure we are on client-side
    const token = localStorage.getItem("token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

/** Safely convert FastAPI string errors or 422 Pydantic validation arrays into plain text. */
export function extractApiError(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;

  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (typeof item === "object" && item !== null && "msg" in item && typeof item.msg === "string") {
          const loc =
            "loc" in item && Array.isArray(item.loc)
              ? item.loc.filter((part: unknown) => part !== "body").join(".")
              : "";
          const cleanMsg = item.msg.replace(/^Value error,\s*/i, "");
          return loc ? `${loc}: ${cleanMsg}` : cleanMsg;
        }
        return "";
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join(" ");
  }

  if (typeof detail === "object" && detail !== null && "msg" in detail && typeof (detail as { msg?: unknown }).msg === "string") {
    return (detail as { msg: string }).msg;
  }

  if (error instanceof Error && error.message && !error.message.startsWith("Request failed with status code")) {
    return error.message;
  }

  return fallback;
}

export default api;
