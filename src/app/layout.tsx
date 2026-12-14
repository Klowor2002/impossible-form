import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: "The Impossible Form — file a permit, survive the paperwork",
  description:
    "A comedy survival game: file a simple permit and watch the bureaucracy form regenerate absurd reactive fields from your answers. Built with OpenUI.",
};

export const viewport: Viewport = { themeColor: "#f3eddc" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
