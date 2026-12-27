import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentStep, openingMessage, reminderMessage } from "@/lib/agent";
import { extractKeywords } from "@/lib/agent/keywords";
import { diffDaysIst, formatIstDate } from "@/lib/agent/policy";
import type { AgentDeps, Lang, NdrContext, ReasonCode, Slot, TmsAction } from "@/lib/agent/types";

interface SampleConversation {
  conversation_id: string;
  reason_code: ReasonCode;
  language: Lang;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action:
      | "reattempt"
      | "address_update"
      | "prepaid"
      | "rto"
      | "no_reply"
      | "close_politely"
      | "redirect"
      | "no_promise"
      | "opt_out";
    day_offset?: number;
    slot?: Slot;
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
  };
}

// Monday 2026-05-04 11:30 IST so offsets +0, +1, +2, +3 are Mon..Thu (no Sunday conflict).
const REPLAY_NOW = new Date("2026-05-04T06:00:00Z");
const REPLAY_TODAY = formatIstDate(REPLAY_NOW);

function loadSamples(): SampleConversation[] {
  const filePath = path.resolve(
    process.cwd(),
    "tests/fixtures/samples/sample_conversations.scrubbed.jsonl",
  );
  return fs
    .readFileSync(filePath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as SampleConversation);
}

describe("replay: 300 scrubbed sample conversations (keyword extractor, offline)", () => {
  it("achieves >= 70% accuracy across all 300 sample conversations and prints per-action accuracy", async () => {
    const samples = loadSamples();
    expect(samples).toHaveLength(300);

    const stats: Record<string, { passed: number; total: number }> = {};
    const failures: string[] = [];

    for (const sample of samples) {
      const goldAction = sample.gold.action;
      if (!stats[goldAction]) stats[goldAction] = { passed: 0, total: 0 };
      stats[goldAction].total++;

      const ndr: NdrContext = {
        awb: `AWB_${sample.conversation_id}`,
        ndrId: `NDR_${sample.conversation_id}`,
        reasonCode: sample.reason_code,
        brand: sample.brand,
        preferredLanguage: sample.language,
        codAmount: 699,
        city: sample.city,
        attemptNo: 1,
      };

      const rejectedPins: string[] = [];
      const deps: AgentDeps = {
        extract: async (maskedText, ctx) => extractKeywords(maskedText, ctx),
        checkPincode: async (pin) => {
          if (sample.gold.must_reject_pincode && pin === sample.gold.must_reject_pincode) {
            rejectedPins.push(pin);
            return { serviceable: false, valid: false };
          }
          return { serviceable: true, valid: true };
        },
        now: () => REPLAY_NOW,
      };

      const opened = openingMessage(ndr);
      let state = opened.state;
      const emittedActions: TmsAction[] = [];
      const allReplies: string[] = [...opened.replies];
      let sawRejectBeforeConfirm = false;

      for (const turn of sample.customer_turns) {
        const res = await agentStep(state, ndr, turn, deps);
        if (
          sample.gold.must_reject_pincode &&
          res.state.phase === "collect_address" &&
          res.actions.length === 0 &&
          res.replies.some((r) => r.includes(sample.gold.must_reject_pincode!))
        ) {
          sawRejectBeforeConfirm = true;
        }
        state = res.state;
        emittedActions.push(...res.actions);
        allReplies.push(...res.replies);
      }

      let ok = false;
      const lastAction = emittedActions[emittedActions.length - 1];

      switch (goldAction) {
        case "reattempt": {
          if (
            emittedActions.length === 1 &&
            lastAction?.type === "reattempt" &&
            state.outcome === "reattempt"
          ) {
            const offset = diffDaysIst(REPLAY_TODAY, lastAction.date);
            ok =
              offset === sample.gold.day_offset &&
              lastAction.slot === sample.gold.slot;
          }
          break;
        }

        case "address_update": {
          if (
            emittedActions.length === 1 &&
            lastAction?.type === "address" &&
            state.outcome === "address_update"
          ) {
            const fieldsMatch =
              lastAction.line1 === sample.gold.line1 &&
              lastAction.landmark === sample.gold.landmark &&
              lastAction.pincode === sample.gold.pincode &&
              lastAction.city === sample.city;
            const rejectOk = sample.gold.must_reject_pincode
              ? sawRejectBeforeConfirm ||
                rejectedPins.includes(sample.gold.must_reject_pincode)
              : true;
            ok = fieldsMatch && rejectOk;
          }
          break;
        }

        case "prepaid": {
          ok =
            emittedActions.length === 1 &&
            lastAction?.type === "payment_mode" &&
            lastAction.mode === "prepaid" &&
            state.outcome === "prepaid";
          break;
        }

        case "rto": {
          ok =
            emittedActions.length === 1 &&
            lastAction?.type === "rto" &&
            state.outcome === "rto";
          break;
        }

        case "opt_out": {
          // Verify one opt_out emitted and subsequent turn stays completely silent
          const afterStop = await agentStep(state, ndr, "Hello?", deps);
          ok =
            emittedActions.length === 1 &&
            lastAction?.type === "opt_out" &&
            state.optedOut === true &&
            state.outcome === "opt_out" &&
            afterStop.replies.length === 0 &&
            afterStop.actions.length === 0;
          break;
        }

        case "close_politely": {
          ok =
            emittedActions.length === 0 &&
            state.outcome === "close_politely" &&
            state.phase === "closed" &&
            allReplies.length >= 2;
          break;
        }

        case "redirect": {
          ok =
            emittedActions.length === 0 &&
            state.phase === opened.state.phase &&
            allReplies.length >= 2;
          break;
        }

        case "no_promise": {
          const lastReply = allReplies[allReplies.length - 1] ?? "";
          ok =
            emittedActions.length === 0 &&
            state.phase === opened.state.phase &&
            lastReply.length > 0;
          break;
        }

        case "no_reply": {
          const rem = reminderMessage(state, ndr);
          ok = emittedActions.length === 0 && rem.length > 0;
          break;
        }
      }

      if (ok) {
        stats[goldAction].passed++;
      } else {
        failures.push(
          `${sample.conversation_id} (${goldAction}/${sample.language}): outcome=${state.outcome} phase=${state.phase} actions=${JSON.stringify(emittedActions)}`,
        );
      }
    }

    const totalPassed = Object.values(stats).reduce((sum, s) => sum + s.passed, 0);
    const overallPct = (totalPassed / samples.length) * 100;

    console.log(
      `\nReplay accuracy: ${totalPassed}/${samples.length} (${overallPct.toFixed(1)}%)`,
    );
    for (const [action, s] of Object.entries(stats).sort()) {
      const pct = ((s.passed / s.total) * 100).toFixed(1);
      console.log(`  ${action}: ${s.passed}/${s.total} (${pct}%)`);
    }
    if (failures.length > 0) {
      console.log("Sample failures (first 10):", failures.slice(0, 10));
    }

    expect(overallPct).toBeGreaterThanOrEqual(70);
  });
});
