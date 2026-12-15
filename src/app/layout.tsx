import type { Metadata } from "next";
import { Crimson_Pro, Inter, Source_Code_Pro } from "next/font/google";
import { cookies } from "next/headers";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { THEME_COOKIE_NAME } from "@/styles/tokens";
import "./globals.css";

const crimsonPro = Crimson_Pro({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-crimson",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-inter",
});

const sourceCodePro = Source_Code_Pro({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-source-code",
});

export const metadata: Metadata = {
  title: "Intent — Intentional Media Consumption",
  description:
    "Bounded daily consumption across Shorts cycles, morning Video windows, and timed Games sessions.",
  icons: {
    icon: "/icon.svg",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const savedTheme = cookieStore.get(THEME_COOKIE_NAME)?.value;
  const htmlClass = savedTheme === "dark" ? "dark" : "";

  return (
    <html
      lang="en"
      className={`${htmlClass} ${crimsonPro.variable} ${inter.variable} ${sourceCodePro.variable}`}
      suppressHydrationWarning
    >
      <body className="bg-light-background text-light-on-background dark:bg-dark-background dark:text-dark-on-background font-body antialiased">
        <ThemeProvider>
          <MotionProvider>{children}</MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
