import { HeatMapClient } from "./HeatMapClient";

/**
 * Island Heat Map — Lopez Island warmed in where the jobs are. Reads only
 * /api/jobs (no money). Gated by the "heat-map" view in src/lib/views.ts.
 */
export const dynamic = "force-dynamic";

export default function HeatMapPage() {
  return <HeatMapClient />;
}
