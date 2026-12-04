import type { NextRequest } from "next/server";
import { finishConnection, GOOGLE } from "@/lib/connect-flow";

export const dynamic = "force-dynamic";

/** Finishes the Fitbit (Google Health) connection. */
export const GET = (req: NextRequest) => finishConnection(req, GOOGLE);
