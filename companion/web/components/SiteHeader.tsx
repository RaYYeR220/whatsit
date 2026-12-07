"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { HOME_ID } from "@/lib/config";

import styles from "./SiteHeader.module.css";

const LINKS = [
  { href: "/", label: "Therapist" },
  { href: "/bridge", label: "Voice bridge" },
];

export function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className={styles.header}>
      <div className={`page ${styles.inner}`}>
        <Link href="/" className={styles.brand}>
          <span className={styles.mark} aria-hidden />
          Whatsit
        </Link>
        <span className={styles.home}>{HOME_ID}</span>
        <nav className={styles.nav} aria-label="Pages">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={styles.link}
              aria-current={pathname === link.href ? "page" : undefined}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
