import Link from "next/link";
/**
 * Weather Header — Platform-consistent header
 *
 * Left: Weather logo + "Weather" text
 * Right: Home, AppDrawer, NotificationBell, UserMenu
 */

import { CloudSun } from "lucide-react";
import * as LucideIcons from "lucide-react";

function kebabToPascal(s: string): string {
  return s.split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}
import { getSession } from "@/lib/auth";
import { createApiClient } from "@/lib/api";

const api = createApiClient("ye-weather");
import { AppDrawer } from "./app-drawer";
import { NotificationBell } from "./notification-bell";
import { UserMenu } from "./user-menu";
import { HomeButton } from "./home-button";
import { BrandedAppTitle } from "./branded-app-title";
import { PhoneBar } from "./phone-bar";

export async function WeatherHeader() {
  const session = await getSession("ye-weather");
  if (!session) return null;

  const headerConfig = await api.fetchHeaderConfig(session.userId);

  const user = headerConfig?.user ?? {
    id: session.userId,
    name: session.name ?? session.username,
    username: session.username,
    email: session.email,
    is_admin: session.isAdmin,
  };

  const apps = (headerConfig?.navigation as { apps?: Array<{
    id: string;
    name: string;
    custom_name: string | null;
    icon: string | null;
    custom_icon_url: string | null;
    url: string | null;
    order: number;
    status: string | null;
    visible: boolean;
    header_display_mode?: string;
    branding_css?: Record<string, unknown> | null;
    branding_font_url?: string | null;
    branding_css_chars?: string[] | null;
  }> })?.apps ?? [];

  const unreadCount = headerConfig?.notifications?.unread_count ?? 0;
  const uiBaseUrl = (headerConfig as Record<string, unknown>)?.ui_base_url as string || "";

  const selfApp = (headerConfig?.navigation as { self?: (typeof apps)[number] | null } | undefined)?.self ?? apps.find((a: { id: string }) => a.id === "weather" || a.id === "ye-weather");
  // This app as the dashboard knows it, for its settings row in the account menu.
  const menuAppId = selfApp?.id ?? "weather";
  const displayMode = selfApp?.header_display_mode ?? "logo-text";
  const brandingCss = selfApp?.branding_css as React.CSSProperties | null | undefined;
  const brandingFontUrl = selfApp?.branding_font_url as string | null | undefined;
  const brandingCssChars = selfApp?.branding_css_chars as string[] | null | undefined;

  // User-customized name and icon
  const displayName = selfApp?.custom_name ?? "Weather";
  const customIcon = selfApp?.custom_icon_url;

  let renderedIcon: React.ReactNode = <CloudSun className="h-5 w-5" />;
  if (customIcon) {
    if (customIcon.startsWith("emoji:")) {
      renderedIcon = <span className="text-lg leading-none">{customIcon.replace("emoji:", "")}</span>;
    } else if (customIcon.startsWith("/") || customIcon.startsWith("http") || customIcon.startsWith("data:")) {
      // eslint-disable-next-line @next/next/no-img-element
      renderedIcon = <img src={customIcon} alt="" className="h-5 w-5 rounded object-cover" />;
    } else {
      const IconComp = (LucideIcons as Record<string, unknown>)[kebabToPascal(customIcon)];
      if (IconComp != null) {
        const LucideIcon = IconComp as React.ComponentType<{ className?: string }>;
        renderedIcon = <LucideIcon className="h-5 w-5" />;
      }
    }
  }

  const resolvedFontUrl = brandingFontUrl
    ? (brandingFontUrl.startsWith("http") ? brandingFontUrl : `${uiBaseUrl}${brandingFontUrl}`)
    : null;

  return (
    <>
      <header className="ye-mobile-top-header sticky top-0 z-50 grid h-14 max-[640px]:h-12 grid-cols-[minmax(0,1fr)_minmax(0,640px)_minmax(0,1fr)] items-center gap-3 border-b border-border/40 bg-background/95 px-4 backdrop-blur-md">
        <Link
          href="/"
          className="flex min-w-0 items-center justify-start gap-2 font-semibold text-foreground hover:text-foreground/80 transition-colors"
          title={displayName}
         prefetch={false}>
          {displayMode !== "text-only" && renderedIcon}
          {displayMode !== "icon-only" && (
            brandingCss
              ? <BrandedAppTitle name={displayName} css={brandingCss} fontUrl={resolvedFontUrl} charTransforms={brandingCssChars} />
              : <span>{displayName}</span>
          )}
        </Link>

        <div className="ye-mobile-top-center min-w-0" />

        <div className="ye-mobile-top-actions flex min-w-0 items-center justify-end gap-1">
          <HomeButton uiBaseUrl={uiBaseUrl} />
          <AppDrawer uiBaseUrl={uiBaseUrl} />
          <NotificationBell initialCount={unreadCount} uiBaseUrl={uiBaseUrl} />
          <UserMenu
            username={user.name ?? user.username ?? ""}
            avatarUrl={headerConfig?.user?.avatar_url}
            uiBaseUrl={uiBaseUrl}
            appId={menuAppId}
          />
        </div>
      </header>

      <PhoneBar
        places={[]}
        username={user.name ?? user.username ?? ""}
        isAdmin={user.is_admin ?? false}
        avatarUrl={headerConfig?.user?.avatar_url}
        initialCount={unreadCount}
        uiBaseUrl={uiBaseUrl}
        appId={menuAppId}
      />
    </>
  );
}
