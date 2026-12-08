import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/user", "/user/complaint", "/user/dashboard", "/auth/login/user", "/auth/register"],
        disallow: ["/admin", "/auth/login/admin", "/auth/register/admin"],
      },
    ],
  };
}
