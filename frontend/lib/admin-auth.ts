export interface AdminSession {
  token: string;
  role: string;
  subject: string;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = atob(padded);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function getAdminSession(): AdminSession | null {
  if (typeof window === "undefined") return null;
  const token = localStorage.getItem("token");
  const role = localStorage.getItem("role");
  if (!token || role !== "admin") return null;

  const payload = decodeJwtPayload(token);
  const jwtRole = typeof payload?.role === "string" ? payload.role : role;
  if (jwtRole && jwtRole !== "admin") return null;

  const exp = typeof payload?.exp === "number" ? payload.exp : null;
  if (exp && exp * 1000 < Date.now()) {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    return null;
  }

  const subject =
    typeof payload?.sub === "string" && payload.sub.trim()
      ? payload.sub
      : "officer@samadhanai.gov";

  return { token, role: "admin", subject };
}

export function clearAdminSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("token");
  localStorage.removeItem("role");
}
