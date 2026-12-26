import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./color-schemes.css";
import { cn } from "@/lib/utils";
import { appearanceScript } from "@/lib/appearance";
import { Providers } from "./providers";











const sans = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-plex-sans",
  display: "swap",
});



const mono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
  adjustFontFallback: false,
});






const display = localFont({
  src: [
    { path: "./fonts/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument",
  display: "swap",
});





const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "梳子 AI",
  description: "梳子 AI · 数据接入、探索与分析",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (




    <html
      lang="zh-CN"
      data-theme="minimal"
      className={cn(sans.variable, mono.variable, display.variable, inter.variable)}
      suppressHydrationWarning
    >
      <head>








        <meta
          httpEquiv="Content-Security-Policy"
          content="frame-src 'self' blob: data: https://www.loom.com https://challenges.cloudflare.com"
        />
        <script dangerouslySetInnerHTML={{ __html: appearanceScript }} />
      </head>
      <body className="font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
