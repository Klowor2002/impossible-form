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
});
