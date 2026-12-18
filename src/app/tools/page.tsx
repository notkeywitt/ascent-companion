import { ToolsClient } from "./ToolsClient";

/**
 * Tools inventory: list, edit, scan → relocate, and add tools. All of it runs in
 * the browser against the /api/tools routes, so the page itself just renders
 * the client component.
 */
export default function ToolsPage() {
  return <ToolsClient />;
}
