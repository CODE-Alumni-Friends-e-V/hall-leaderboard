import type { NextRequest } from "next/server";
import { GOOGLE, startConnection } from "@/lib/connect-flow";

export const dynamic = "force-dynamic";

/** Starts the Fitbit (Google Health) connection. */
export const GET = (req: NextRequest) => startConnection(req, GOOGLE);
