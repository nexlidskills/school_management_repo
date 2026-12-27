import type { Metadata, Viewport } from "next";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/libre-caslon-text/700.css";
import "./globals.css";
import { OfflineBanner, ServiceWorker } from "@/components/app-shell";

export const metadata: Metadata = {
  title: { default: "Termly", template: "%s · Termly" },
  description: "School management for nursery, primary and secondary schools",
  applicationName: "Termly",
  // On iPhone, Add to Home Screen opens Termly full screen with this name.
  appleWebApp: { capable: true, title: "Termly", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width", initialScale: 1,
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#0b5d63" }, { media: "(prefers-color-scheme: dark)", color: "#0d1416" }],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        {children}
        <OfflineBanner />
        <ServiceWorker />
      </body>
    </html>
  );
}
