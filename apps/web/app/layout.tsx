import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TERRA · climate risk twin",
  description: "Planetary climate digital twin on synthetic climate cubes: scroll from orbit through temperature, ocean and wildfire, scrub 1950-2100, compare present and future, regional risk with backtested models.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#03050a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
