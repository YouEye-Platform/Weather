import { NextResponse } from "next/server";
import { ensureSchema } from "@/lib/db/migrate";
import { APP_VERSION, SOURCE_TREE } from "@/lib/app-version";

const startTime = Date.now();
let dbReady = false;
let lastDbError = "";

export async function GET() {
  if (!dbReady) {
    try {
      await ensureSchema();
      dbReady = true;
    } catch (error) {
      // DB not available yet — still report healthy for the container
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastDbError) {
        lastDbError = message;
        console.warn(`[health] database not ready: ${message}`);
      }
    }
  }

  return NextResponse.json({
    status: "ok",
    app: "ye-weather",
    version: APP_VERSION,
    source_tree: SOURCE_TREE,
    uptime: Math.floor((Date.now() - startTime) / 1000),
    database: dbReady ? "connected" : "pending",
  });
}
