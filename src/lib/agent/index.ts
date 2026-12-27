// Public entry point of the agent area. The agent owner replaces these stubs.
import type {
  AgentDeps,
  AgentState,
  AgentStepResult,
  BrandConfig,
  Lang,
  NdrContext,
} from "./types";

export * from "./types";

export function openingMessage(
  _ndr: NdrContext,
  _brand?: BrandConfig,
): { state: AgentState; replies: string[] } {
  throw new Error("agent not implemented");
}

export async function agentStep(
  _state: AgentState,
  _ndr: NdrContext,
  _customerText: string,
  _deps: AgentDeps,
): Promise<AgentStepResult> {
  throw new Error("agent not implemented");
}

export function reminderMessage(_state: AgentState, _ndr: NdrContext): string {
  throw new Error("agent not implemented");
}

export function writeFailedMessage(_lang: Lang): string {
  throw new Error("agent not implemented");
}

export function maskPII(text: string): { masked: string; found: string[] } {
  return { masked: text, found: [] };
}

export function createLlmExtractor(_env: {
  geminiKey?: string;
  groqKey?: string;
}): AgentDeps["extract"] {
  throw new Error("agent not implemented");
}
