import type { NextConfig } from "next";

// Only the app's own origin. Next.js injects small inline scripts and styles, so those are allowed;
// the development server also needs eval for fast refresh.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "@react-pdf/renderer"],
  // Expense receipts can be up to 2 MB (checked again in the action and the database).
  // useOffline: when the network drops, saving (a register, scores) waits and is sent once it returns.
  experimental: { serverActions: { bodySizeLimit: "3mb" }, useOffline: true },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Not on PDF downloads, so the browser's own PDF viewer can open them.
      { source: "/:path((?!.*/pdf$).*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
      // The service worker is always fetched fresh, so an update reaches every phone.
      { source: "/sw.js", headers: [
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
      ] },
    ];
  },
};

export default nextConfig;
