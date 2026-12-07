import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, JetBrains_Mono } from "next/font/google";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { WalletProvider } from "@/components/wallet-provider";
import "./globals.css";

// Mono for timestamps, addresses and evidence ids; body text uses the system sans stack (globals.css).
const mono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

// Display face for page titles and the hero figures; self-hosted by next/font (no request to Google from the browser).
const display = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["500", "700", "800"],
});

export const metadata: Metadata = {
  title: { default: "Undertow", template: "%s · Undertow" },
  description:
    "Evidence-backed risk reports for Solana tokens: what happened, which signals fired, and the data behind every number. Not financial advice.",
};

export const viewport: Viewport = {
  themeColor: "#050606",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${mono.variable} ${display.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-base text-foreground">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-foreground">
          Skip to content
        </a>
        <WalletProvider>
          <SiteHeader />
          <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
            {children}
          </main>
          <SiteFooter />
        </WalletProvider>
      </body>
    </html>
  );
}
