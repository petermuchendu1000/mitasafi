import localFont from "next/font/local";

export const homeFont = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  weight: "200 800",
  display: "swap",
  variable: "--font-mitasafi-home",
  fallback: ["Arial"],
});
