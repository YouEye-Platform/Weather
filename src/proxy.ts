import { createCanvasProxy } from "@/lib/proxy";
import { initSession } from "@/lib/auth";

initSession("ye-weather");

export const proxy = createCanvasProxy({
  appId: "ye-weather",
  publicRoutes: ["/embed/timeline/", "/embed/widget/"],
  // The home's Weather wallpaper asks for current-conditions with a ticket the route redeems with YouEye.
  ticketRoutes: ["/api/inter-app/provide"],
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons).*)"],
};
