import { seesAllMileage } from "@/lib/mileageScope";
import type { Role } from "@/lib/views";

/**
 * The Driver written on a new trip. Office and admin may name any driver (they
 * log for the crew); everyone else is the signed-in person, by roster name, so a
 * body value cannot put a trip under someone else.
 */
export function logDriver(role: Role | undefined | null, bodyDriver: unknown, rosterName: string): string {
  if (seesAllMileage(role)) return String(bodyDriver ?? "").trim().slice(0, 100);
  return rosterName.trim();
}
