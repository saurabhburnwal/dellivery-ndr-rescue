import type { Metadata, Viewport } from "next";
import {
  Inter,
  JetBrains_Mono,
  Noto_Sans_Devanagari,
  Noto_Sans_Kannada,
  Noto_Sans_Tamil,
} from "next/font/google";
import { themeScript } from "@/components/ThemeToggle";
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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#3b3bf5" },
    { media: "(prefers-color-scheme: dark)", color: "#34359c" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The script below sets data-theme before React starts.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body
        className={`${inter.variable} ${code.variable} ${deva.variable} ${taml.variable} ${knda.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
