/**
 * The Impossible Form's game engine — deterministic, server-side.
 *
 * The model parses the player's free-form answers and lays out the form
 * screen; THIS function owns all game state: stage, patience, points,
 * which absurd fields spawn next, and the stamped/rejected verdict.
 * The model never invents fields, never does the scoring itself, and must
 * render exactly the fields this tool returns — that is what makes the
 * generated UI the game engine instead of window dressing.
 *
 * State is passed back and forth as a JSON blob through the tool call
 * (there is no database in this demo app). A missing or corrupt blob
 * starts a fresh game at stage 1; a valid blob resumes exactly.
 */

export const advanceFormTool = {
  type: "function" as const,
  name: "advance_form",
  description:
    "Advance The Impossible Form game. Call this BEFORE rendering any form screen: " +
    "on 'start' (player names a permit or taps a starter) it opens the case and returns the " +
    "stage-1 fields; on 'answer' it scores the player's answers, deducts patience, and returns " +
    "the next stage's fields (or the final verdict); on 'appeal' it spends the one-time appeal " +
    "to restore patience. Always pass the exact 'state' JSON the tool returned last turn " +
    "(omit it only to start a new game). Render exactly the fields the tool returns — never " +
    "invent fields, never change patience or points yourself.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "'start' to open a new permit case, 'answer' to submit the player's answers to the current fields, 'appeal' to use the one-time patience appeal.",
      },
      permit: {
        type: "string",
        description: "The permit being filed, e.g. 'Permit to Keep a Houseplant'. Required on 'start'; ignored afterwards.",
      },
      answers: {
        type: "array",
        description: "The player's answers to the current fields, one per field the tool returned. Each answer: the field id and the player's value in their own words.",
        items: {
          type: "object",
          properties: {
            field: { type: "string", description: "The field id returned by the tool, e.g. 'guest-velocity'." },
            value: { type: "string", description: "What the player wrote for that field." },
          },
          required: ["field", "value"],
          additionalProperties: false,
        },
      },
      state: {
        type: "string",
        description: "The exact state JSON string the tool returned on the previous turn. Omit (or pass an empty string) only when starting a new game.",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
  strict: false,
};

/** One absurd field the Department can demand. */
export type FormField = {
  id: string;
  label: string;
  hint: string;
  absurdity: number; // 1 (mildly bureaucratic) to 5 (fully unhinged)
};

export type GameState = {
  v: 1;
  permit: string;
  formNo: string;
  stage: number; // 1..5, the form screen the player is on
  patience: number; // 100 at start; 0 = the Department wins
  points: number; // Bureaucracy Points
  fieldsAnswered: number;
  appealUsed: boolean;
  seed: number; // deterministic field rotation for this permit
  log: string[]; // running case log, newest last
};

export type AdvanceResult = GameState & {
  nextFields: FormField[];
  verdict: {
    outcome: "STAMPED" | "REJECTED";
    permitNumber?: string;
    reason: string;
    points: number;
  } | null;
  events: string[]; // what happened this turn, for the model to narrate
};

const TOTAL_STAGES = 5;
const STARTING_PATIENCE = 100;
const POINTS_PER_FIELD = 10;
const APPEAL_RESTORE = 15;

/** The Department's arsenal: every field it can demand, in rotation order. */
const FIELD_POOL: FormField[] = [
  { id: "guest-velocity", label: "Guest Velocity Declaration", hint: "How fast, in guests per hour, do your visitors arrive?", absurdity: 3 },
  { id: "not-three-goblins", label: "Proof You Are Not Three Goblins in a Trench Coat", hint: "Tick the box. The box is watching.", absurdity: 5 },
  { id: "support-cactus", label: "Emotional Support Cactus Registration", hint: "Name the cactus. The cactus must countersign.", absurdity: 4 },
  { id: "intent-to-water", label: "Declaration of Intent to Water (in triplicate)", hint: "State your watering intentions three times, identically.", absurdity: 3 },
  { id: "plant-maiden-name", label: "Your Plant's Mother's Maiden Name", hint: "If unknown, invent one and commit to it forever.", absurdity: 4 },
  { id: "apologies-to-plant", label: "Number of Times You Have Apologised to a Houseplant", hint: "Be honest. The plant has already told us.", absurdity: 4 },
  { id: "not-a-spy", label: "Solemn Oath That the Plant Is Not a Spy", hint: "Swear it. Mean it. The plant is listening.", absurdity: 5 },
  { id: "fee-fee", label: "Permit Fee Fee", hint: "The fee for paying the fee. Amount: one (1) fee.", absurdity: 3 },
  { id: "leaf-count", label: "Declaration of Leaf Count (±2 leaves)", hint: "Count them. Do not count the same leaf twice. Do not miss one.", absurdity: 2 },
  { id: "gnome-census", label: "Neighbourhood Gnome Census Consent", hint: "Do you consent to the gnomes being counted? They consent to you.", absurdity: 4 },
  { id: "proof-of-sunlight", label: "Proof of Sunlight (attach the sun)", hint: "A photograph of the sun is acceptable. The sun must be legible.", absurdity: 5 },
  { id: "pottery-provenance", label: "Pottery Provenance Certificate", hint: "Where was the pot born? Who were its parents?", absurdity: 3 },
  { id: "emergency-fern", label: "Emergency Contact (must be a fern)", hint: "A fern. Not a friend. A fern.", absurdity: 4 },
  { id: "photosynthetic-intent", label: "Statement of Photosynthetic Intent", hint: "Does the plant intend to photosynthesise? Answer under oath.", absurdity: 3 },
  { id: "humidity-alibi", label: "Humidity Alibi for the 14th of March", hint: "Where was the humidity on the 14th of March? Provide witnesses.", absurdity: 5 },
  { id: "read-this-declaration", label: "Declaration That You Have Read This Declaration", hint: "Reading this declaration counts as reading this declaration.", absurdity: 2 },
  { id: "soil-sample", label: "Soil Sample (non-edible)", hint: "One (1) soil sample. Do not eat the soil sample.", absurdity: 2 },
  { id: "bureaucrat-blood", label: "Signature in the Blood of a Bureaucrat (ink acceptable)", hint: "Ink is acceptable. Blood is preferred. Bureaucrat not provided.", absurdity: 5 },
];

const REJECTION_REASONS = [
  "Form 27-B was filed on a Tuesday. The Department does not process Tuesdays.",
  "The applicant's handwriting was deemed 'too confident' for a permit of this nature.",
  "A gnome objected. The Department sides with the gnome.",
  "The plant filed a counter-complaint. The plant wins on points.",
  "The applicant blinked during Section 4. Blinking is a confession.",
  "Insufficient whimsy detected in the applicant's answers. Whimsy is mandatory.",
];

/** Tiny deterministic hash: same permit always opens the same case. */
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function permitNumber(permit: string, answers: number): string {
  const h = hashString(`${permit}|${answers}`);
  return `IF-2026-${String(h % 90000 + 10000)}`;
}

// Cyrillic/Greek letters visually identical to Latin ones, mapped BEFORE
// lower-casing so e.g. Greek capital Nu (looks like Latin N) folds to "n"
// while small nu folds to "v". Accepted trade-off: Cyrillic small en (н)
// maps to "n", so the Cyrillic word "на" folds to "na" and is charged as
// the evasion "n/a".
const HOMOGLYPHS: Record<string, string> = {
  "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "n", "о": "o",
  "р": "p", "с": "c", "т": "t", "у": "y", "х": "x", "і": "i", "ј": "j",
  "ѕ": "s", "ԁ": "d", "ԛ": "q", "ԝ": "w", "һ": "h",
  "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "N", "О": "O",
  "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X", "І": "I", "Ј": "J",
  "Ѕ": "S", "Ԁ": "D", "Ԛ": "Q", "Ԝ": "W", "Һ": "H",
  "α": "a", "β": "b", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o",
  "ρ": "p", "τ": "t", "υ": "u", "χ": "x",
  "Α": "A", "Β": "B", "Ε": "E", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N",
  "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X",
};

function answerKey(value: string): string {
  const decomposed = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\p{Cf}/gu, "");
  let folded = "";
  for (const ch of decomposed) folded += HOMOGLYPHS[ch] ?? ch;
  return folded.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const EVASION_KEYS = new Set<string>(
  ["i don't know", "idk", "not sure", "n/a", "none", "skip", "pass", "no idea"].map(answerKey),
);

function isEvasive(value: string): boolean {
  const key = answerKey(value);
  return key === "" || EVASION_KEYS.has(key);
}

/** Deterministic rotation: which fields spawn at a given stage for this permit. */
function fieldsForStage(seed: number, stage: number): FormField[] {
  const count = stage >= 4 ? 3 : 2;
  const out: FormField[] = [];
  for (let k = 0; k < count; k++) {
    const idx = (seed + (stage - 1) * 3 + k * 5) % FIELD_POOL.length;
    out.push(FIELD_POOL[idx]);
  }
  return out;
}

function freshState(permit: string): GameState {
  const seed = hashString(permit.toLowerCase().trim());
  return {
    v: 1,
    permit: permit.trim(),
    formNo: `IF-${String(seed % 9000 + 1000)}`,
    stage: 1,
    patience: STARTING_PATIENCE,
    points: 0,
    fieldsAnswered: 0,
    appealUsed: false,
    seed,
    log: [`Case ${`IF-${String(seed % 9000 + 1000)}`} opened: ${permit.trim()}.`],
  };
}

function parseState(raw: unknown): GameState | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GameState>;
    if (
      parsed.v !== 1 ||
      typeof parsed.permit !== "string" ||
      typeof parsed.stage !== "number" ||
      typeof parsed.patience !== "number" ||
      typeof parsed.points !== "number" ||
      typeof parsed.fieldsAnswered !== "number" ||
      typeof parsed.seed !== "number"
    ) {
      return null;
    }
    return {
      ...parsed,
      appealUsed: parsed.appealUsed === true,
      log: Array.isArray(parsed.log) ? (parsed.log as string[]) : [],
      formNo: typeof parsed.formNo === "string" ? parsed.formNo : "IF-0000",
    } as GameState;
  } catch {
    return null;
  }
}

function toResult(state: GameState, events: string[]): AdvanceResult {
  const terminal = state.stage > TOTAL_STAGES;
  return {
    ...state,
    nextFields: terminal ? [] : fieldsForStage(state.seed, state.stage),
    verdict: null,
    events,
  };
}

export async function executeAdvanceForm(argsJson: string): Promise<string> {
  let action: string;
  let permit = "";
  let answers: Array<{ field?: unknown; value?: unknown }> = [];
  let rawState = "";
  try {
    const args = JSON.parse(argsJson || "{}") as {
      action?: unknown;
      permit?: unknown;
      answers?: unknown;
      state?: unknown;
    };
    if (typeof args.action !== "string" || !args.action.trim()) {
      return JSON.stringify({ error: "action is required: 'start', 'answer' or 'appeal'" });
    }
    action = args.action.trim().toLowerCase();
    if (typeof args.permit === "string") permit = args.permit;
    if (Array.isArray(args.answers)) answers = args.answers;
    if (typeof args.state === "string") rawState = args.state;
  } catch {
    return JSON.stringify({ error: "invalid JSON arguments" });
  }

  if (action === "start") {
    if (!permit.trim()) {
      return JSON.stringify({ error: "permit is required on 'start': what is the player filing for?" });
    }
    const state = freshState(permit);
    state.log.push("Stage 1 fields issued. The Department is watching.");
    return JSON.stringify(
      toResult(state, [
        `Case ${state.formNo} opened. The Department of Impossible Forms acknowledges your existence — provisionally.`,
        "Answer every field. The form is listening.",
      ]),
    );
  }

  const state = parseState(rawState);
  if (!state) {
    return JSON.stringify({
      error: "no valid game state — call 'start' first with the permit the player is filing for",
    });
  }
  if (state.stage > TOTAL_STAGES) {
    return JSON.stringify({ error: "this case is already closed — start a new permit to play again" });
  }

  if (action === "appeal") {
    if (state.appealUsed) {
      return JSON.stringify(
        toResult(state, ["Appeal denied: the one-time appeal has already been spent. The Department remembers everything."]),
      );
    }
    state.appealUsed = true;
    state.patience = Math.min(STARTING_PATIENCE, state.patience + APPEAL_RESTORE);
    state.log.push(`Appeal granted: +${APPEAL_RESTORE} patience (one-time).`);
    const result = toResult(state, [
      `Appeal GRANTED. A clerk stamps your forehead and restores ${APPEAL_RESTORE} patience. Do not waste it.`,
    ]);
    return JSON.stringify(result);
  }

  if (action !== "answer") {
    return JSON.stringify({ error: `unknown action '${action}': use 'start', 'answer' or 'appeal'` });
  }

  // Score the submitted answers against the current stage's fields.
  const current = fieldsForStage(state.seed, state.stage);
  const events: string[] = [];
  let answered = 0;
  let evasions = 0;
  for (const field of current) {
    const hit = answers.find((a) => a.field === field.id);
    const value = typeof hit?.value === "string" ? hit.value : "";
    if (isEvasive(value)) {
      evasions += 1;
      events.push(`Evasion surcharge on "${field.label}": the Department fines vagueness.`);
    } else {
      answered += 1;
      state.log.push(`Answered "${field.label}": ${value.trim().slice(0, 80)}`);
    }
  }
  // Patience budget: a fully honest run costs 87 of 100 (stages 1–3: 2 fields,
  // stages 4–5: 3 fields, at 4+stage per field), so surviving is possible but
  // never free — evasions (+5 each) and the appeal (+15, once) decide the margin.
  const costPerField = 4 + state.stage;
  const patienceLost = (answered + evasions) * costPerField + evasions * 5;
  state.patience = Math.max(0, state.patience - patienceLost);
  state.points += answered * POINTS_PER_FIELD;
  state.fieldsAnswered += answered;
  events.push(
    `Stage ${state.stage} filed: ${answered} answer(s) accepted, ${evasions} evasion(s). Patience −${patienceLost} (now ${state.patience}).`,
  );

  // Terminal checks: patience first (the Department wins ties), then the stamp.
  if (state.patience <= 0) {
    const reason = REJECTION_REASONS[hashString(state.permit + state.fieldsAnswered) % REJECTION_REASONS.length];
    const result: AdvanceResult = {
      ...state,
      nextFields: [],
      verdict: { outcome: "REJECTED", reason, points: state.points },
      events: [
        ...events,
        "PATIENCE EXHAUSTED. The Department closes your case with a sigh you can hear through the wall.",
      ],
    };
    state.log.push(`REJECTED: ${reason}`);
    return JSON.stringify(result);
  }

  state.stage += 1;
  if (state.stage > TOTAL_STAGES) {
    const bonus = state.patience * 2;
    state.points += bonus;
    const number = permitNumber(state.permit, state.fieldsAnswered);
    const result: AdvanceResult = {
      ...state,
      nextFields: [],
      verdict: {
        outcome: "STAMPED",
        permitNumber: number,
        reason: `All ${TOTAL_STAGES} stages survived. The Department stamps permit ${number} with a stamp it keeps just for occasions like this.`,
        points: state.points,
      },
      events: [
        ...events,
        `STAMPED! Permit ${number} is yours. Patience bonus +${bonus} points. Frame it. The Department already has.`,
      ],
    };
    state.log.push(`STAMPED permit ${number}. Points: ${state.points}.`);
    return JSON.stringify(result);
  }

  state.log.push(`Stage ${state.stage} fields issued.`);
  events.push(`Stage ${state.stage} of ${TOTAL_STAGES}: the form regenerates. It has learned things about you.`);
  return JSON.stringify(toResult(state, events));
}
