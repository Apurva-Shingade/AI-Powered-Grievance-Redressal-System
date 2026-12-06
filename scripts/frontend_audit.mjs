/**
 * Verification helper for frontend security headers, SEO tags, and robots.txt.
 * Usage:
 *   node scripts/frontend_audit.mjs http://127.0.0.1:3000
 */

const baseUrl = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const routes = ["/", "/user", "/user/dashboard", "/user/complaint", "/admin", "/auth/login/user", "/auth/login/admin"];

const requiredHeaders = [
  "content-security-policy",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "cross-origin-opener-policy",
];

let failed = false;

for (const route of routes) {
  const url = `${baseUrl}${route}`;
  const res = await fetch(url);
  const html = await res.text();
  const missingHeaders = requiredHeaders.filter((h) => !res.headers.get(h));
  const hasMetaDesc = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']+["']/i.test(html);
  const hasPoweredBy = res.headers.has("x-powered-by");

  console.log(
    JSON.stringify({
      route,
      status: res.status,
      hasMetaDesc,
      missingHeaders,
      hasPoweredBy,
    }),
  );

  if (res.status !== 200 || !hasMetaDesc || missingHeaders.length > 0 || hasPoweredBy) {
    failed = true;
  }
}

const robotsRes = await fetch(`${baseUrl}/robots.txt`);
const robotsBody = await robotsRes.text();
const robotsOk = robotsRes.status === 200 && /User-Agent:/i.test(robotsBody);
console.log(JSON.stringify({ route: "/robots.txt", status: robotsRes.status, robotsOk }));
if (!robotsOk) failed = true;

if (failed) process.exit(1);
