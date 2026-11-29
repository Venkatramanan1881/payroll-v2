import type { Metadata } from "next";
import "./theme.css";
import "./globals.css";

export const metadata: Metadata = { title: "PayLedger", description: "Payroll, attendance and workforce administration" };

// The default colour palette: "mono" (black & white) or any palette in theme.css. Users pick their own in Settings → Appearance.
const PALETTE = "mono";

// Sets the saved light/dark and colour choices before paint so the page never flashes the wrong one.
const themeInit = `try{var s=localStorage,h=document.documentElement,v=s.getItem("theme"),p=s.getItem("palette");if(v)h.dataset.theme=v;if(p)h.dataset.palette=p}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-palette={PALETTE} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600;700&family=Google+Sans+Code:wght@400;500&family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..400,0..1,0&display=block"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      {/* Extensions such as Grammarly add attributes to <body> before React loads. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
