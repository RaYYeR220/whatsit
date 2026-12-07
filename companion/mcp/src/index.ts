#!/usr/bin/env node
// Whatsit MCP server: lets a speech therapist's assistant see how naming
// practice is going at home and choose the words for the next session.
//
// Runs over stdio. Reads go through the public REST API (read-only by RLS);
// changing words goes through the set-targets edge function with the
// therapist's token.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { fetchAttemptsSince, fetchRecentAttempts, fetchTargetsSince, saveTargets } from "./backend.js";
import { config } from "./config.js";
import { dayKey, helpLabel, KIND_LABELS, progressByDay, summarise } from "./progress.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOME = /^[a-z0-9][a-z0-9-]{0,62}$/;

const homeId = z
  .string()
  .regex(HOME, "lowercase letters, digits and hyphens")
  .default(config.defaultHomeId)
  .describe(`The home to look at. Defaults to "${config.defaultHomeId}".`);

function reply(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function failure(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: message }], isError: true };
}

/** First calendar day of a window of `days` days ending today. */
function windowStart(days: number): { firstDay: string; since: Date } {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return { firstDay: dayKey(since, config.timeZone), since };
}

const server = new McpServer(
  { name: "whatsit", version: "1.0.0" },
  {
    instructions:
      "Whatsit is naming practice for people with aphasia, done on real objects at home with SPECS glasses. " +
      "Each attempt records the target word, what the person said, the kind of answer, and how much help they needed " +
      "(hint level 0 = named unaided, 1 = after a hint built from their own words, 2 = after the first sound, 3 = after hearing the word). " +
      "Use get_progress for an overview, recent_attempts for detail, and set_words to choose the words the glasses practise.",
  },
);

server.registerTool(
  "get_progress",
  {
    title: "Naming progress",
    description:
      "Progress for a home over the last few days: per day and per word, the number of attempts, how many were named " +
      "unaided, the least help needed, and the last thing said. Includes a one-paragraph plain-English summary.",
    inputSchema: {
      home_id: homeId,
      days: z.number().int().min(1).max(90).default(7).describe("How many days to look back. Defaults to 7."),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ home_id, days }) => {
    try {
      const { firstDay, since } = windowStart(days);
      const [attempts, targets] = await Promise.all([
        fetchAttemptsSince(home_id, since),
        fetchTargetsSince(home_id, firstDay),
      ]);
      const byDay = progressByDay(attempts, targets, config.timeZone);
      const today = dayKey(new Date(), config.timeZone);
      return reply({
        home_id,
        days,
        time_zone: config.timeZone,
        summary: summarise(home_id, days, byDay, attempts, today),
        by_day: byDay,
      });
    } catch (err) {
      return failure(err);
    }
  },
);

server.registerTool(
  "recent_attempts",
  {
    title: "Recent attempts",
    description: "The latest naming attempts in a home, newest first, with what was said and how much help was needed.",
    inputSchema: {
      home_id: homeId,
      limit: z.number().int().min(1).max(200).default(20).describe("How many attempts to return. Defaults to 20."),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ home_id, limit }) => {
    try {
      const attempts = await fetchRecentAttempts(home_id, limit);
      return reply({
        home_id,
        attempts: attempts.map((a) => ({
          at: a.created_at,
          word: a.word,
          said: a.said,
          kind: a.kind,
          meaning: KIND_LABELS[a.kind] ?? a.kind,
          hint_level: a.hint_level,
          help: helpLabel(a.hint_level),
          hint_source: a.hint_source,
          petals_filled: a.petals_filled,
        })),
      });
    } catch (err) {
      return failure(err);
    }
  },
);

server.registerTool(
  "set_words",
  {
    title: "Set the practice words",
    description:
      "Choose the words a home practises on a given day (defaults to today). The glasses switch to the new words " +
      "straight away if the Lens is running. Words are everyday object names: letters, spaces and hyphens, up to 24 characters.",
    inputSchema: {
      home_id: homeId,
      words: z
        .array(z.string().min(1).max(24))
        .min(1)
        .max(12)
        .describe('The object names to practise, for example ["kettle", "mug", "toaster"]. Five works best.'),
      day: z
        .string()
        .regex(DAY, "YYYY-MM-DD")
        .optional()
        .describe("The day these words are for, as YYYY-MM-DD. Defaults to today."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async ({ home_id, words, day }) => {
    try {
      const today = dayKey(new Date(), config.timeZone);
      const { target, broadcast } = await saveTargets({ homeId: home_id, words, day: day ?? today });
      const isToday = target.day === today;
      const note = !isToday
        ? `Saved for ${target.day}. The glasses will use these words on that day.`
        : broadcast
          ? `Saved for today. The glasses in ${home_id} switch to these words live if the Lens is running, and load them next time it opens.`
          : `Saved for today. The live update did not go out, so the glasses pick the words up next time the Lens opens.`;
      return reply({ saved: target, live_update_sent: broadcast, note });
    } catch (err) {
      return failure(err);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`whatsit MCP server ready (backend ${config.supabaseUrl})`);
