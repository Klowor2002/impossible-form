import assert from "node:assert/strict";
import { test } from "node:test";

import { executeAdvanceForm } from "./form-engine.ts";

type Result = {
  stage: number;
  patience: number;
  points: number;
  nextFields: { id: string }[];
  verdict: { outcome: "STAMPED" | "REJECTED"; points: number } | null;
};

async function call(args: Record<string, unknown>): Promise<Result> {
  return JSON.parse(await executeAdvanceForm(JSON.stringify(args)));
}

// The engine ignores keys it does not know, so the whole result round-trips
// as the next turn's state.
async function play(evasive: boolean): Promise<Result> {
  let result = await call({ action: "start", permit: "Permit to Keep a Houseplant" });
  while (!result.verdict) {
    const answers = result.nextFields.map((field) => ({
      field: field.id,
      value: evasive ? "idk" : `A considered answer about ${field.id}`,
    }));
    result = await call({ action: "answer", state: JSON.stringify(result), answers });
  }
  return result;
}

test("a new case opens at stage 1 with 100 patience and fields", async () => {
  const result = await call({ action: "start", permit: "Permit to Keep a Houseplant" });
  assert.equal(result.stage, 1);
  assert.equal(result.patience, 100);
  assert.ok(result.nextFields.length > 0);
});

test("an honest run is stamped with 146 points and 13 patience to spare", async () => {
  const result = await play(false);
  assert.equal(result.verdict?.outcome, "STAMPED");
  assert.equal(result.verdict?.points, 146);
  assert.equal(result.patience, 13);
});

test("an all-evasive run is rejected at stage 4 with 0 points", async () => {
  const result = await play(true);
  assert.equal(result.verdict?.outcome, "REJECTED");
  assert.equal(result.verdict?.points, 0);
  assert.equal(result.stage, 4);
});

test("the single appeal restores patience once and cannot be reused", async () => {
  const started = await call({ action: "start", permit: "Permit to Keep a Houseplant" });
  const answers = started.nextFields.map((field) => ({ field: field.id, value: `answer for ${field.id}` }));
  const afterStage = await call({ action: "answer", state: JSON.stringify(started), answers });

  const appealed = await call({ action: "appeal", state: JSON.stringify(afterStage) });
  assert.equal(appealed.patience, Math.min(100, afterStage.patience + 15));

  const again = await call({ action: "appeal", state: JSON.stringify(appealed) });
  assert.equal(again.patience, appealed.patience);
});
