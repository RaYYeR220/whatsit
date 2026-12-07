import type { Metadata } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";

import { SiteHeader } from "@/components/SiteHeader";

import "./globals.css";
import styles from "./layout.module.css";

const serif = Instrument_Serif({
  variable: "--font-serif",
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
});

const sans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const mono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Whatsit for therapists",
    template: "%s · Whatsit",
  },
  description:
    "Follow naming practice in the kitchen as it happens, and choose the words for the next session.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <SiteHeader />
        <main className={styles.main}>{children}</main>
        <footer className={styles.footer}>
          <div className={`page ${styles.footerInner}`}>
            <p>Whatsit · finding words again on the objects at home, with SPECS.</p>
            <p>Practice logs go to the person&rsquo;s own therapist only. Audio is never stored.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
