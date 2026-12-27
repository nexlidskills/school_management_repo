import type { MetadataRoute } from "next";

/** Lets phones install Termly like an app (Android: Install app; iPhone: Add to Home Screen). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Termly – school management",
    short_name: "Termly",
    description: "Registers, results, report cards, fees and messages for your school.",
    start_url: "/dashboard?source=app",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#0b5d63",
    categories: ["education", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
