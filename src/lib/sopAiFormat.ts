import Anthropic from "@anthropic-ai/sdk";

import { trackClaudeUsage } from "@/lib/aiUsage";
import { draftFromAi, SOP_CATEGORIES, type SopDraft } from "@/lib/sops";

const MODEL = "claude-sonnet-5";
// Leaves room for adaptive thinking as well as the answer (see digest/claude.ts).
const MAX_TOKENS = 16_000;

const SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    category: { type: "string", enum: [...SOP_CATEGORIES] },
    body: { type: "string" },
    beforeYouStart: { type: "string" },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          steps: {
            type: "array",
            items: {
              type: "object",
              properties: { text: { type: "string" }, warning: { type: "string" } },
              required: ["text", "warning"],
              additionalProperties: false,
            },
          },
        },
        required: ["title", "steps"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "category", "body", "beforeYouStart", "sections"],
  additionalProperties: false,
};

const PROMPT = `You are tidying a standard operating procedure (SOP) for Ascent Building Co., a residential construction company in Washington. The text below was pasted from an older system (often Basecamp). Turn it into a clean, structured SOP.

RULES:
1. Keep the company's meaning and every real step. Do not invent steps, tools, names or numbers.
2. "title": a short plain title. "category": the best fit from the list given.
3. "body": a one or two sentence intro, or "" if there is none.
4. "beforeYouStart": who does this, what starts it, the tools used and what to have on hand. Use only what the text says; "" if it says nothing.
5. "sections": group steps under short section titles. One action per step, starting with an action word (Open, Enter, Send). Do not put numbers in the step text.
6. "warning" on a step: only where the text warns what goes wrong if the step is skipped. Otherwise "".
7. Update old names: "Smart Contractor" becomes "JobTread"; "TSheets" becomes "Time Clock / Labor"; "CCB" becomes "WA Contractor Registration".
8. Plain, everyday English for a construction office. No jargon.

PASTED TEXT:
`;

/** Ask Claude to turn free text into an SOP draft. Null when there is no key, Claude fails or refuses, or nothing usable came back. */
export async function formatSopWithAi(text: string): Promise<SopDraft | null> {
  try {
    // The SDK reads ANTHROPIC_API_KEY itself; with no key the call throws.
    const res = await new Anthropic().messages.create(
      {
        model: MODEL,
        max_tokens: MAX_TOKENS,
        messages: [{ role: "user", content: PROMPT + text }],
        output_config: { format: { type: "json_schema", schema: SCHEMA } },
      },
      { timeout: 55_000 },
    );
    trackClaudeUsage("sops.format", MODEL, res.usage);
    if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return null;
    const out = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const j = JSON.parse(out) as Record<string, unknown>;
    const draft = draftFromAi({ ...j, before: j.beforeYouStart });
    return draft && draft.sections.length ? draft : null;
  } catch {
    return null;
  }
}
