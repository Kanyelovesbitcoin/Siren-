import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Siren · A fire drill for your chatbot",
  description: "Send your own chatbot the tricks attackers use, see what gets through and get a prompt to fix each problem. Runs on your computer.",
  icons: { icon: "/siren.svg" },
};

export const viewport: Viewport = {
  themeColor: "#0b0b0e",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
