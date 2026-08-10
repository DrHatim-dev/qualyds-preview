import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const psTimes = localFont({
  src: "../../public/assets/PSTimes-Regular.hY69LrJ0.woff2",
  variable: "--font-ps-times",
  display: "swap",
});

const helveticaNeue = localFont({
  src: "../../public/assets/HelveticaNeue-Regular.XE2tdPOO.woff2",
  variable: "--font-helvetica-neue",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://qualyds.com",
  ),
  title: "Qualyds — Création et refonte de sites web",
  description:
    "Qualyds conçoit et développe des sites web sur mesure, à partir de zéro ou en refonte, adaptés à votre activité, votre produit, votre marque et vos préférences.",
  applicationName: "Qualyds",
  alternates: {
    canonical: "/",
  },
  icons: {
    icon: [{ url: "/images/favicon/qualyds.svg", type: "image/svg+xml" }],
    shortcut: "/images/favicon/qualyds.svg",
  },
  manifest: "/images/favicon/site.webmanifest",
  openGraph: {
    type: "website",
    locale: "fr_FR",
    url: "/",
    siteName: "Qualyds",
    title: "Qualyds — Création et refonte de sites web",
    description:
      "Qualyds conçoit et développe des sites web sur mesure, à partir de zéro ou en refonte, adaptés à votre activité, votre produit, votre marque et vos préférences.",
    images: [
      {
        url: "/media/agency/showreel/poster.jpg",
        width: 1400,
        height: 788,
        alt: "Qualyds — Création et refonte de sites web",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Qualyds — Création et refonte de sites web",
    description:
      "Qualyds conçoit et développe des sites web sur mesure, à partir de zéro ou en refonte.",
    images: ["/media/agency/showreel/poster.jpg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" className={`${psTimes.variable} ${helveticaNeue.variable}`}>
      <body>{children}</body>
    </html>
  );
}
