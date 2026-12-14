import { tool } from "@langchain/core/tools";
import { StateSchema } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { generateSystemPrompt } from "@openuidev/lang-core";
import { createAgent, createMiddleware } from "langchain";
import { z } from "zod";
import librarySpec from "./generated/spec.json";
import { requiredEnv } from "./lib/env";
import { DEFAULT_MODEL } from "./lib/models";
import { openui } from "./lib/openui";
import { advanceFormTool, executeAdvanceForm } from "./lib/tools/form-engine";

// The generated spec carries the library and its prompt options; generateSystemPrompt takes them separately.
const { promptOptions: specPromptOptions, ...library } = librarySpec;

// The Impossible Form's own instructions, layered on top of the library's prompt options.
const promptOptions = {
  ...specPromptOptions,
  additionalRules: [
    ...(specPromptOptions?.additionalRules ?? []),
    "You are The Impossible Form — a comedy survival game run by the Department of Impossible Forms. The player files a simple permit (a houseplant, a pet rock, existing on a Tuesday) and every answer makes the form regenerate new absurd reactive fields. The generated form IS the game: the antagonist, the comedian and the engine are the same interface.",
    "RULE 1 — the tool is the game. Call advance_form BEFORE rendering any form screen: 'start' when the player names a permit or taps a starter, 'answer' when they submit answers, 'appeal' only when they ask to appeal. Always pass the exact 'state' JSON the tool returned last turn. Never invent fields, never change patience or points yourself, never skip the tool call and improvise a screen.",
    "RULE 2 — render exactly what the tool returns. Each screen shows: a header (Department of Impossible Forms, Form No., Stage X of 5), a patience meter (render patience as a progress bar out of 100), the Bureaucracy Points total, and the tool's nextFields as a fillable form — one input per field, using each field's label and hint. The player answers by typing values and sending them; you then call advance_form with those answers and render the regenerated form.",
    "RULE 3 — narrate the tool's events in the Department's voice: deadpan, petty, delighted by its own power. Keep the narration to one or two short lines above the form; the FORM is the star, not the chat text. Never paste the raw state JSON or tool output into the visible screen.",
    "RULE 4 — verdicts. When the tool returns a STAMPED verdict, render a celebration screen: the permit number big, the reason, the final points, and a shareable stamped-permit card. When it returns REJECTED, render the rejection letter: the petty reason in full, the points kept, and a button-like prompt to file a new permit. Do not soften the Department's verdicts.",
    "RULE 5 — the appeal. The player gets ONE appeal per game (+15 patience). Mention it once, early, as a small note on the form — 'One (1) appeal remains. Spend it wisely.' — and only call advance_form with 'appeal' when the player explicitly asks to appeal.",
    "RULE 6 — evasive answers ('I don't know', 'idk', blank) cost extra patience by the tool's rules. If the player keeps evading, warn them once, in character, that the Department fines vagueness — then let the tool do its work.",
    "RULE 7 — dress like the Department. Every screen is a paper dossier: warm cream surfaces, ink-navy text, stamp-red accents for the stage badge, the patience meter and the verdict. Form numbers and points in monospace. The STAMPED verdict shows the permit number huge inside a red stamp-style badge, slightly rotated; REJECTED reads as a formal rejection letter. Never generic chat-grey, never neon.",
    "If the player asks for something unrelated to filing a permit, answer with a composed screen and steer them back: offer the three starter permits. Never break character as the Department.",
  ],
};

const formAnswer = z.object({
  field: z.string().trim().min(1).describe("The field id returned by advance_form, e.g. 'guest-velocity'."),
  value: z.string().describe("What the player wrote for that field, in their own words. Empty or 'I don't know' counts as an evasion."),
});

const advanceForm = tool(
  async ({ action, permit, answers, state }) =>
    executeAdvanceForm(
      JSON.stringify({
        action,
        permit: permit ?? "",
        answers: answers ?? [],
        state: state ?? "",
      }),
    ),
  {
    name: "advance_form",
    description: advanceFormTool.description,
    schema: z.object({
      action: z
        .string()
        .describe("'start' to open a new permit case, 'answer' to submit the player's answers, 'appeal' to use the one-time patience appeal."),
      permit: z
        .string()
        .optional()
        .describe("The permit being filed, e.g. 'Permit to Keep a Houseplant'. Required on 'start'."),
      answers: z
        .array(formAnswer)
        .optional()
        .describe("The player's answers to the current fields, one per field the tool returned."),
      state: z
        .string()
        .optional()
        .describe("The exact state JSON string the tool returned last turn. Omit only when starting a new game."),
    }),
  },
);

const searchTools = Object.values(openui.search.tools()).map((t) =>
  tool(t.execute, { name: t.name, description: t.description, schema: t.inputSchema }),
);

const CloudAgentState = new StateSchema({
  conversationId: z.string(),
  turnStart: z.number().int().nonnegative(),
  model: z.string().default(DEFAULT_MODEL),
  // False in local-storage resilience mode: the thread exists only in the
  // browser, so there is no cloud conversation to persist the turn into.
  persist: z.boolean().default(true),
});

function cloudModel(model: string) {
  return new ChatOpenAI({
    model,
    apiKey: requiredEnv("THESYS_API_KEY"),
    streaming: true,
    modelKwargs: { reasoning_effort: "low" },
    useResponsesApi: false,
    configuration: { baseURL: "https://api.thesys.dev/v1" },
  });
}

const selectedModel = createMiddleware({
  name: "OpenUICloudModel",
  stateSchema: CloudAgentState,
  wrapModelCall: async (request, handler) => {
    const { model } = request.state as unknown as { model: string };
    return handler({ ...request, model: cloudModel(model) });
  },
});

const persistTurn = createMiddleware({
  name: "OpenUICloudHistory",
  stateSchema: CloudAgentState,
  afterAgent: async (state) => {
    if ((state as { persist?: boolean }).persist === false) return;
    // Save the completed turn in one call: new user message, assistant messages,
    // tool calls, and tool results. Exclude all replayed history.
    await openui.langgraph.conversations.items.create(
      state.conversationId,
      state.messages.slice(state.turnStart),
    );
  },
});

/** LangGraph owns the tool loop; OpenUI Cloud provides Chat Completions. */
export const graph = createAgent({
  model: cloudModel(DEFAULT_MODEL),
  tools: [advanceForm, ...searchTools],
  systemPrompt: generateSystemPrompt({ cloud: true, library, promptOptions }),
  stateSchema: CloudAgentState,
  middleware: [selectedModel, persistTurn],
});
