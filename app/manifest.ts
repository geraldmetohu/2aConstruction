import type { MetadataRoute } from "next";

/** So the client area (and the trades' site app) can be added to a phone's home screen with 2A's name and icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "2A Construction",
    short_name: "2A Construction",
    description: "House extensions, loft conversions, refurbishments and roofing across London and the South East.",
    start_url: "/my-quotes",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0d3b72",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
