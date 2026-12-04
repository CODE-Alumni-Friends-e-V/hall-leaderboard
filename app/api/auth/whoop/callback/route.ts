import type { NextRequest } from "next/server";
import { finishConnection, WHOOP } from "@/lib/connect-flow";

export const dynamic = "force-dynamic";

/** Finishes the WHOOP connection. */
export const GET = (req: NextRequest) => finishConnection(req, WHOOP);
