import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Dellivery Assist",
    short_name: "Dellivery",
    description: "Arrange another delivery, update your address or get help with your parcel.",
    display: "standalone",
    background_color: "#f8f7fc",
    theme_color: "#3b3bf5",
    icons: [
      { src: "/icons/parcel.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icons/parcel-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/parcel-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
