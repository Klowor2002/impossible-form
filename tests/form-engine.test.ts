import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  executeAdvanceForm,
  type AdvanceResult,
} from "../src/lib/tools/form-engine.ts";

type ToolResult = AdvanceResult & { error?: string };

async function call(args: Record<string, unknown>): Promise<ToolResult> {
  return JSON.parse(await executeAdvanceForm(JSON.stringify(args))) as ToolResult;
}

function stateOf(result: ToolResult): string {
  return JSON.stringify({
    v: result.v,
    permit: result.permit,
    formNo: result.formNo,
    stage: result.stage,
    patience: result.patience,
    points: result.points,
    fieldsAnswered: result.fieldsAnswered,
    appealUsed: result.appealUsed,
    seed: result.seed,
    log: result.log,
  });
}

async function startGame(): Promise<ToolResult> {
  const started = await call({ action: "start", permit: "Permit to Keep a Houseplant" });
  assert.equal(started.error, undefined);
  assert.equal(started.stage, 1);
  assert.equal(started.patience, 100);
  assert.equal(started.nextFields.length, 2);
  return started;
}

async function answerStage(
  current: ToolResult,
  valueFor: (fieldId: string) => string,
): Promise<ToolResult> {
  // Answers always match the fields the tool issued for the current stage;
  // only the pure game state (no nextFields) goes back to the tool.
  return call({
    action: "answer",
    state: stateOf(current),
    answers: current.nextFields.map((field) => ({ field: field.id, value: valueFor(field.id) })),
  });
}

describe("The Impossible Form game engine", () => {
  it("stamps an honest run: 13 patience left and 146 points survive all 5 stages", async () => {
    let result = await startGame();
    for (let stage = 1; stage <= 5; stage++) {
      result = await answerStage(result, () => "a thorough, honest answer");
    }
    assert.equal(result.verdict?.outcome, "STAMPED");
    assert.match(result.verdict?.permitNumber ?? "", /^IF-2026-\d{5}$/);
    assert.equal(result.patience, 13);
    assert.equal(result.points, 146);
    assert.equal(result.stage, 6);
    assert.deepEqual(result.nextFields, []);

    // A stamped case is closed: scoring it again changes nothing.
    const replay = await answerStage(result, () => "another answer");
    assert.match(replay.error ?? "", /already closed/);
  });

  it("rejects an all-evasive run at stage 4 with 0 points — and stays rejected", async () => {
    let result = await startGame();
    for (let stage = 1; stage <= 4; stage++) {
      result = await answerStage(result, () => "idk");
    }
    assert.equal(result.verdict?.outcome, "REJECTED");
    assert.equal(result.points, 0);
    assert.equal(result.patience, 0);

    // Regression: the rejected state used to stay mid-game, so answering
    // again farmed points and an appeal resurrected the permit.
    const replay = await answerStage(result, () => "an actually real answer");
    assert.match(replay.error ?? "", /already closed/);
    const appeal = await call({ action: "appeal", state: stateOf(result) });
    assert.match(appeal.error ?? "", /already closed/);
  });

  it("grants the one-time appeal (+15 patience) exactly once", async () => {
    let result = await startGame();
    result = await answerStage(result, () => "a thorough, honest answer");
    result = await answerStage(result, () => "a thorough, honest answer");
    assert.equal(result.patience, 78);

    const appealed = await call({ action: "appeal", state: stateOf(result) });
    assert.equal(appealed.appealUsed, true);
    assert.equal(appealed.patience, 93);
    assert.equal(appealed.stage, 3);

    const again = await call({ action: "appeal", state: stateOf(appealed) });
    assert.equal(again.appealUsed, true);
    assert.equal(again.patience, 93);
    assert.match(again.events.join(" "), /already been spent/);
  });

  it("charges evasions written with punctuation or a curly apostrophe", async () => {
    const started = await startGame();
    const result = await answerStage(started, () => "I don’t know.");
    assert.equal(result.patience, 80);
    assert.match(result.events.join(" "), /2 evasion/);
  });

  it("charges evasions smuggled past punctuation stripping (ellipsis, quotes, spacing, zero-width, fullwidth)", async () => {
    const smuggled = [
      "idk…",
      "idk。",
      '"idk"',
      "(idk)",
      "i  don't   know",
      "i\u00A0don't\u00A0know",
      "idk\u200B",
      "…",
      "i dont know",
      "ｉｄｋ",
      "IDK ?",
    ];
    for (const value of smuggled) {
      const started = await startGame();
      const result = await answerStage(started, () => value);
      assert.equal(result.patience, 80, `expected evasion surcharge for ${JSON.stringify(value)}`);
      assert.equal(result.points, 0, `expected no points for ${JSON.stringify(value)}`);
    }
  });

  it("charges evasions smuggled with internal separators, format chars, and lookalikes", async () => {
    const smuggled = [
      // Internal separators between the letters/words of a listed evasion.
      "i.d.k",
      "i-d-k",
      "i_d_k",
      "i d k",
      "i don ' t know",
      "n / a",
      "no\u2010idea",
      // Invisible format characters inside the evasion (not just trailing).
      "i\u200Edk",
      "id\u200Fk",
      "i\u00ADdk",
      "i\u2061dk",
      "i\uFE0Fdk",
      // Script lookalikes and diacritics for the same letters.
      "іdk",
      "id\u043A",
      "ídk",
      "ìdk",
      "i\u0301dk",
      "ıdk",
    ];
    for (const value of smuggled) {
      const started = await startGame();
      const result = await answerStage(started, () => value);
      assert.equal(result.patience, 80, `expected evasion surcharge for ${JSON.stringify(value)}`);
      assert.equal(result.points, 0, `expected no points for ${JSON.stringify(value)}`);
    }
  });

  it("rejects a run answered entirely with smuggled evasions, like a plain all-evasive run", async () => {
    let result = await startGame();
    for (let stage = 1; stage <= 4; stage++) {
      result = await answerStage(result, () => "i.d.k");
    }
    assert.equal(result.verdict?.outcome, "REJECTED");
    assert.equal(result.points, 0);
    assert.equal(result.patience, 0);
  });

  it("does not charge substantive non-ASCII answers as evasions", async () => {
    for (const value of ["同意", "да", "はい、よろしいです", "café", "Ευχαριστώ πολύ", "schön, grün", "동의합니다"]) {
      const started = await startGame();
      const result = await answerStage(started, () => value);
      assert.equal(result.patience, 90, `expected honest scoring for ${JSON.stringify(value)}`);
      assert.equal(result.points, 20);
    }
  });

  it("counts null answer entries as evasions instead of throwing", async () => {
    const started = await startGame();
    const result = await call({
      action: "answer",
      state: stateOf(started),
      answers: [null, null],
    });
    assert.equal(result.error, undefined);
    assert.equal(result.patience, 80);
    assert.equal(result.points, 0);
  });

  it("charges evasions carrying invisible filler letters, and filler-only answers", async () => {
    const smuggled = [
      "idk\u115F",
      "idk\u1160",
      "i\u3164dk",
      "idk\uFFA0",
      "i\u115Fdk",
      "\u115F",
      "\u3164\u3164",
    ];
    for (const value of smuggled) {
      const started = await startGame();
      const result = await answerStage(started, () => value);
      assert.equal(result.patience, 80, `expected evasion surcharge for ${JSON.stringify(value)}`);
      assert.equal(result.points, 0, `expected no points for ${JSON.stringify(value)}`);
    }
  });

  it("does not charge honest answers that merely contain an evasion word", async () => {
    for (const value of ["none of your business", "pass the fern please", "a thorough answer."]) {
      const started = await startGame();
      const result = await answerStage(started, () => value);
      assert.equal(result.patience, 90, `expected honest scoring for ${JSON.stringify(value)}`);
      assert.equal(result.points, 20);
    }
  });

  it("rejects missing permits, missing state, unknown actions and corrupt state", async () => {
    assert.match((await call({ action: "start", permit: "  " })).error ?? "", /permit is required/);
    assert.match((await call({ action: "answer", answers: [] })).error ?? "", /call 'start' first/);

    const started = await startGame();
    const unknown = await call({ action: "bribe", state: stateOf(started) });
    assert.match(unknown.error ?? "", /unknown action/);

    const corrupt = JSON.parse(stateOf(started)) as Record<string, unknown>;
    corrupt.stage = 2.5;
    const garbled = await call({ action: "answer", state: JSON.stringify(corrupt), answers: [] });
    assert.match(garbled.error ?? "", /call 'start' first/);
  });

  it("rejects corrupt state beyond the basic integer/range checks", async () => {
    const started = await startGame();
    const base = JSON.parse(stateOf(started)) as Record<string, unknown>;
    const mutations: Array<[string, (state: Record<string, unknown>) => void]> = [
      // Unsafe/huge seeds made fieldsForStage index the pool with
      // precision-losing floats (duplicate fields) instead of rejecting.
      ["seed above the hash range", (s) => (s.seed = 1e21)],
      ["seed at MAX_SAFE_INTEGER + 1", (s) => (s.seed = 9007199254740993)],
      // Unbounded counters.
      ["points far beyond any issued score", (s) => (s.points = 1000000000)],
      ["points inconsistent with fieldsAnswered", (s) => (s.points = 10)],
      ["fieldsAnswered beyond the 12 fields in a game", (s) => (s.fieldsAnswered = 1000000)],
      // Empty / oversized permit text round-tripping through every turn.
      ["empty permit", (s) => (s.permit = "")],
      ["oversized permit", (s) => (s.permit = "P".repeat(201))],
      // Non-string and oversized log entries echoed back to the model.
      ["non-string log entries", (s) => (s.log = [123, null])],
      ["oversized log", (s) => (s.log = Array.from({ length: 65 }, () => "entry"))],
      ["oversized log entry", (s) => (s.log = ["x".repeat(257)])],
      // appealUsed must be a real boolean, not a coercible lookalike.
      ["string appealUsed", (s) => (s.appealUsed = "false")],
      // Patience 0 mid-game must not be appealable back to life: a live
      // case only reaches 0 by closing at stage 6.
      ["patience 0 at stage 3", (s) => { s.patience = 0; s.stage = 3; }],
    ];
    for (const [name, mutate] of mutations) {
      const corrupt = { ...base };
      mutate(corrupt);
      const action = name.startsWith("patience 0") ? "appeal" : "answer";
      const result = await call({ action, state: JSON.stringify(corrupt), answers: [] });
      assert.match(result.error ?? "", /call 'start' first/, `expected rejection for ${name}`);
    }
  });

  it("does not round-trip unknown keys smuggled into the state blob", async () => {
    const started = await startGame();
    const smuggled = { ...(JSON.parse(stateOf(started)) as Record<string, unknown>), junk: "x".repeat(1000) };
    const result = await call({
      action: "answer",
      state: JSON.stringify(smuggled),
      answers: started.nextFields.map((field) => ({ field: field.id, value: "honest answer" })),
    });
    assert.equal(result.error, undefined);
    assert.equal(result.stage, 2);
    assert.equal("junk" in result, false);
  });

  it("rejects an oversized permit on start instead of issuing unusable state", async () => {
    const result = await call({ action: "start", permit: "P".repeat(201) });
    assert.match(result.error ?? "", /permit is too long/);
  });
});
