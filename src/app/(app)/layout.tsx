import { getPageSession } from "@/lib/auth/page-session";
import { createApiClient } from "@/lib/api";
import { WeatherHeader } from "@/components/layout/weather-header";
import { LaunchRequirementsBanner } from "@/components/launch-requirements-banner";
import { InstallBanner } from "@/components/pwa/install-banner";

const api = createApiClient("ye-weather");

/**
 * The app's own pages: the header (and the phone's bar) above them. The embeds (`src/app/embed/`) are outside this
 * group, so the server never sends them the header or the overlay frames its buttons load. The URLs are the same: a
 * folder in parentheses is not part of the path.
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPageSession("ye-weather").catch(() => null);
  const launchRequirements = session ? await api.getLaunchRequirements(session.userId) : null;

  return (
    <>
      {session && <WeatherHeader />}
      {session && <LaunchRequirementsBanner appName="Weather" requirements={launchRequirements} />}
      <main>{children}</main>
      <InstallBanner appName="Weather" />
    </>
  );
}
