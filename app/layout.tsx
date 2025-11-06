import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WildCard Bingo",
  description: "Real-time multiplayer WildCard Bingo"
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
