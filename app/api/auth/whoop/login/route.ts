import type { NextRequest } from "next/server";
import { startConnection, WHOOP } from "@/lib/connect-flow";

export const dynamic = "force-dynamic";

/** Starts the WHOOP connection. WHOOP documents no PKCE, so state is the CSRF guard. */
export const GET = (req: NextRequest) => startConnection(req, WHOOP);
