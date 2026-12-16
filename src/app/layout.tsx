import { getTranslations as getInterfaceTranslations } from "next-intl/server";
import { localeDirection } from "@/lib/locale";
import { getAppLocale } from "@/i18n/runtime";
import { LocaleRefresh } from "@/components/locale-refresh";
/**
 * Root Layout — Weather App
 *
 * Fetches theme from YE-UI, applies CSS variables and dark/light mode.
 * Renders the full platform header with app drawer, notifications, etc.
 * Wraps content in NextIntlClientProvider for i18n support.
 */

import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import "./globals.css";
import { getPageSession } from "@/lib/auth/page-session";
import { createApiClient } from "@/lib/api";

const api = createApiClient("ye-weather");
import {
  getThemeCSSVariables,
  getThemeMode,
  generateThemeStyle,
  generateSystemThemeScript,
} from "@/lib/theme";

export async function generateMetadata(): Promise<Metadata> {
  const translateInterface = await getInterfaceTranslations("interface");
  const appName = process.env.APP_NAME || "Weather";
  return {
    title: appName,
    description: translateInterface("m37feb615d99f"),
    icons: { icon: "/api/pwa/icon?size=32" },
    appleWebApp: {
      capable: true,
      statusBarStyle: "black-translucent",
      title: appName,
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#06b6d4",
  width: "device-width",
  initialScale: 1,
};

/**
 * The root layout: the page itself, its look and its language, for every route. The header (and the phone's bar)
 * is the app pages' own (`(app)/layout.tsx`): the embeds (`/embed/…`) are outside that group, so the server sends
 * them without it and without the overlay frames its buttons load.
 */
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Try to get session for theme — will be null on auth routes
  const session = await getPageSession("ye-weather").catch(() => null);

  let headerConfig = null;
  if (session) {
    headerConfig = await api.fetchHeaderConfig(session.userId);
  }

  const cssVariables = getThemeCSSVariables(headerConfig);
  const themeStyle = generateThemeStyle(cssVariables);
  const themeMode = getThemeMode(headerConfig);

  const isSystemTheme = themeMode === "system";
  const htmlClass = isSystemTheme ? "" : themeMode;

  const locale = await getAppLocale();
  const messages = await getMessages({ locale });

  return (
    <html lang={locale} dir={localeDirection(locale)} className={htmlClass} suppressHydrationWarning>
      <head>
        {isSystemTheme && (
          <script dangerouslySetInnerHTML={{ __html: generateSystemThemeScript() }} />
        )}
        {themeStyle && (
          <style
            id="ye-theme"
            dangerouslySetInnerHTML={{ __html: themeStyle }}
          />
        )}
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <LocaleRefresh locale={locale} endpoint="/api/locale" />
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
