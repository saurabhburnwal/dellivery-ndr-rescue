import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createLlmExtractor } from "../src/lib/agent";
import { replayConversation } from "../src/lib/evaluation/replay";
import { sampleSchema, type Sample } from "../src/lib/evaluation/sample";
import { scoreConversation, summarize, type ConversationScore } from "../src/lib/evaluation/score";

async function loadSamples(path: string, limit: number) {
  const samples: Sample[] = [];
  const lines = (await readFile(path, "utf8")).split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      samples.push(sampleSchema.parse(JSON.parse(line)));
    } catch {
      // Do not print a row containing customer messages on parse errors.
      throw new Error(`Invalid conversation in ${path} at line ${index + 1}`);
    }
    if (samples.length === limit) break;
  }
  if (!samples.length) throw new Error(`No conversations in ${path}`);
  return samples;
}

function formatReport(summary: ReturnType<typeof summarize>, mode: string, now: Date) {
  const row = (group: string, stats: typeof summary.overall) => ({
    Group: group,
    Chats: stats.total,
    "Action matches": stats.actionMatches,
    Correct: stats.correct,
    Accuracy: `${(stats.accuracy * 100).toFixed(2)}%`,
  });
  const rows = [
    row("Overall", summary.overall),
    ...Object.entries(summary.byAction).map(([key, value]) => row(`Action · ${key}`, value)),
    ...Object.entries(summary.byLanguage).map(([key, value]) => row(`Language · ${key}`, value)),
  ];
  const { rescued, totalCostInr, costPerRescueInr, totalWrites, duplicateWriteConversations } = summary;
  const cost = costPerRescueInr === null ? "N/A" : `₹${costPerRescueInr.toFixed(6)}`;
  const totals = [
    `${totalWrites} writes across ${summary.overall.total} chats. ${duplicateWriteConversations} chats repeated a write type.`,
    `${rescued} shipments rescued. LLM cost ₹${totalCostInr.toFixed(6)} in total, ${cost} per rescue.`,
  ];
  console.table(rows);
  console.log(totals.join("\n"));

  return [
    "# Dellivery NDR Rescue evaluation",
    "",
    `${mode} · ${now.toISOString()}`,
    "",
    `| ${Object.keys(rows[0]).join(" | ")} |`,
    "| --- | ---: | ---: | ---: | ---: |",
    ...rows.map((r) => `| ${Object.values(r).join(" | ")} |`),
    "",
    ...totals,
    "",
    "Accuracy includes date, slot, pincode, required rejection and write checks where applicable.",
    "Redirect and no-promise use the extracted intent and a reply in an open conversation without a write.",
    "Only correct reattempts, address updates and prepaid conversions count as rescues.",
    "",
  ].join("\n");
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { llm: { type: "boolean" }, limit: { type: "string" } },
  });
  if (positionals.length !== 1) {
    throw new Error("Usage: npx tsx scripts/eval-harness.ts <path.jsonl> [--llm] [--limit N]");
  }
  const limit = Number(values.limit ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("--limit must be a positive integer");

  const samples = await loadSamples(positionals[0], limit);
  const mode = values.llm ? "llm" : "keyword";
  const { GEMINI_API_KEY: geminiKey, GROQ_API_KEY: groqKey, NEBIUS_API_KEY: nebiusKey } = process.env;
  if (values.llm && !geminiKey && !groqKey && !nebiusKey) {
    throw new Error("--llm requires GEMINI_API_KEY, GROQ_API_KEY or NEBIUS_API_KEY");
  }
  const extract = createLlmExtractor(values.llm ? { geminiKey, groqKey, nebiusKey } : {});
  const now = new Date();
  const conversations: ConversationScore[] = [];
  // Three workers share a queue. Keep the report in input order even on slow LLM calls.
  const queue = samples.entries();
  let failed = false;
  async function worker() {
    for (const [index, sample] of queue) {
      if (failed) return;
      try {
        const result = await replayConversation(sample, { extract, now });
        conversations[index] = scoreConversation(sample, result);
      } catch {
        // Stop scheduling paid calls and keep provider errors out of the logs.
        failed = true;
        throw new Error(`Replay failed at conversation ${index + 1}`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);

  const summary = summarize(conversations);
  const markdown = formatReport(summary, mode, now);
  const json = JSON.stringify({ mode, now, summary, conversations }, null, 2);
  await mkdir("reports", { recursive: true });
  await Promise.all([
    writeFile("reports/eval-latest.json", json + "\n"),
    writeFile("reports/eval-latest.md", markdown),
  ]);
  if (summary.duplicateWriteConversations) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Evaluation failed");
  process.exitCode = 1;
});
