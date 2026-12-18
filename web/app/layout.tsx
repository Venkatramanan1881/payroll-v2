import type { Metadata } from "next";
import "./theme.css";
import "./globals.css";
import { ICON_NAMES } from "@/lib/icon-names";

export const metadata: Metadata = { title: "PayLedger", description: "Payroll, attendance and workforce administration" };

// The default colour palette: "mono" (black & white) or any palette in theme.css. An admin sets the organisation's in Settings → Appearance.
const PALETTE = "mono";

// Pages are rendered per request and never cached by Firebase Hosting, so a deploy reaches everyone at once.
export const dynamic = "force-dynamic";

// Sets the saved light/dark and colour choices before paint so the page never flashes the wrong one.
const themeInit = `try{var s=localStorage,h=document.documentElement,v=s.getItem("theme"),p=s.getItem("palette");if(v)h.dataset.theme=v;if(p)h.dataset.palette=p}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-palette={PALETTE} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* Text fonts: the page shows straight away in a fallback font and switches when they arrive. */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600;700&family=Google+Sans+Code:wght@400;500&display=swap" />
        {/* Icons: only the ones the app uses (lib/icon-names.ts, made by scripts/icons.mjs), about 60 KB instead of 3 MB.
            Hidden until loaded so an icon never shows as its name. */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href={`https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,300..400,0..1,0&icon_names=${ICON_NAMES}&display=block`} />
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      {/* Extensions such as Grammarly add attributes to <body> before React loads. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
