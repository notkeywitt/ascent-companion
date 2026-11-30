import { suppliesHandlers } from "@/lib/suppliesApi";

/**
 * Office supplies — the Office Dashboard's Office Supplies card. Rides the
 * "office" view (office + admin) by its /api/office prefix. The handlers:
 * src/lib/suppliesApi.ts.
 */
export const dynamic = "force-dynamic";

const h = suppliesHandlers("office", "/api/office/supplies");
export const GET = h.GET;
export const POST = h.POST;
export const PUT = h.PUT;
export const PATCH = h.PATCH;
export const DELETE = h.DELETE;
