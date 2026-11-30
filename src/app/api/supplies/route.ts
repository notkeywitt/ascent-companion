import { suppliesHandlers } from "@/lib/suppliesApi";

/**
 * Shop supplies — the Shop Supplies page (/supplies) in the Tools group. Gated
 * by the "supplies" view (every role). The handlers: src/lib/suppliesApi.ts.
 */
export const dynamic = "force-dynamic";

const h = suppliesHandlers("shop", "/api/supplies");
export const GET = h.GET;
export const POST = h.POST;
export const PUT = h.PUT;
export const PATCH = h.PATCH;
export const DELETE = h.DELETE;
