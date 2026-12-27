import type { Metadata, Viewport } from "next";
import {
  Inter,
  JetBrains_Mono,
  Noto_Sans_Devanagari,
  Noto_Sans_Kannada,
  Noto_Sans_Tamil,
} from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const code = JetBrains_Mono({ variable: "--font-code", subsets: ["latin"] });
const deva = Noto_Sans_Devanagari({ variable: "--font-deva", subsets: ["devanagari"] });
const taml = Noto_Sans_Tamil({ variable: "--font-taml", subsets: ["tamil"] });
const knda = Noto_Sans_Kannada({ variable: "--font-knda", subsets: ["kannada"] });

export const metadata: Metadata = {
  title: "Dellivery NDR Rescue",
  description: "An AI agent that rescues failed cash-on-delivery deliveries.",
  // The site has its own dark theme. This tag asks the Dark Reader extension to leave the colours alone.
  other: { "darkreader-lock": "true" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#3b3bf5",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body
        className={`${inter.variable} ${code.variable} ${deva.variable} ${taml.variable} ${knda.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
