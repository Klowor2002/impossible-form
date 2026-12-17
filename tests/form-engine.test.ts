import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  executeAdvanceForm,
  type AdvanceResult,
  type GameState,
} from "../src/lib/tools/form-engine.ts";

const PERMIT = "Permit to Keep a Houseplant";
const CLOSED_ERROR = "this case is already closed — start a new permit to play again";

type AnyResult = AdvanceResult & { error?: string };

async function call(args: unknown): Promise<AnyResult> {
  const raw = await executeAdvanceForm(typeof args === "string" ? args : JSON.stringify(args));
  assert.equal(typeof raw, "string");
  return JSON.parse(raw) as AnyResult;
}

async function start(permit: string = PERMIT): Promise<AnyResult> {
  return call({ action: "start", permit });
}

function stateString(result: AnyResult): string {
  return JSON.stringify(result);
}

function stripResult(result: AnyResult): GameState {
  return {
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
    closed: result.closed,
  };
}

async function answerWith(result: AnyResult, value: (fieldId: string, index: number) => string): Promise<AnyResult> {
  const answers = result.nextFields.map((f, i) => ({ field: f.id, value: value(f.id, i) }));
  return call({ action: "answer", answers, state: stateString(result) });
}

async function honestRun(permit: string = PERMIT): Promise<AnyResult> {
  let result = await start(permit);
  for (let i = 0; i < 5; i++) {
    result = await answerWith(result, () => "Gerald");
    if (result.verdict || result.error) break;
  }
  return result;
}

async function evasiveRun(value = "idk", permit: string = PERMIT): Promise<AnyResult> {
  let result = await start(permit);
  for (let i = 0; i < 5; i++) {
    result = await answerWith(result, () => value);
    if (result.verdict || result.error) break;
  }
  return result;
}

const REJECTION_POOL = [
  "Form 27-B was filed on a Tuesday. The Department does not process Tuesdays.",
  "The applicant's handwriting was deemed 'too confident' for a permit of this nature.",
  "A gnome objected. The Department sides with the gnome.",
  "The plant filed a counter-complaint. The plant wins on points.",
  "The applicant blinked during Section 4. Blinking is a confession.",
  "Insufficient whimsy detected in the applicant's answers. Whimsy is mandatory.",
];

const FIELD_POOL_IDS = [
  "guest-velocity", "not-three-goblins", "support-cactus", "intent-to-water",
  "plant-maiden-name", "apologies-to-plant", "not-a-spy", "fee-fee", "leaf-count",
  "gnome-census", "proof-of-sunlight", "pottery-provenance", "emergency-fern",
  "photosynthetic-intent", "humidity-alibi", "read-this-declaration", "soil-sample",
  "bureaucrat-blood",
];

describe("T1 start", () => {
  test("opens stage 1 with full patience and two fields", async () => {
    const r = await start();
    assert.equal(r.error, undefined);
    assert.equal(r.stage, 1);
    assert.equal(r.patience, 100);
    assert.equal(r.points, 0);
    assert.equal(r.closed, null);
    assert.equal(r.nextFields.length, 2);
    assert.match(r.formNo, /^IF-\d{4}$/);
  });

  test("same permit gives the same fields", async () => {
    const a = await start("Permit to Keep a Pet Rock");
    const b = await start("Permit to Keep a Pet Rock");
    assert.deepEqual(a.nextFields, b.nextFields);
    assert.equal(a.seed, b.seed);
    assert.equal(a.formNo, b.formNo);
  });

  test("normalises permit whitespace and control characters", async () => {
    const messy = await start("  Permit   to\nKeep a\tHouseplant  ");
    assert.equal(messy.permit, PERMIT);
    assert.deepEqual(messy.nextFields, (await start()).nextFields);
    const controlled = await start("Permit\u0007 to Keep a Houseplant");
    assert.equal(controlled.permit, PERMIT);
  });

  test("truncates a long permit to 120 characters with an event", async () => {
    const r = await start("x".repeat(500));
    assert.equal(r.permit.length, 120);
    assert.ok(r.events.some((e) => /truncat/i.test(e)), `events: ${r.events.join(" | ")}`);
    assert.ok(r.log.every((line) => !line.includes("\n")));
  });

  test("blank permit is an error", async () => {
    for (const permit of ["", "   ", "\u0001\u0002"]) {
      const r = await start(permit);
      assert.match(r.error ?? "", /permit is required/);
    }
    const missing = await call({ action: "start" });
    assert.match(missing.error ?? "", /permit is required/);
  });
});

describe("T2 honest run", () => {
  test("stamps with 13 patience left and 146 points", async () => {
    const r = await honestRun();
    assert.equal(r.error, undefined);
    assert.equal(r.verdict?.outcome, "STAMPED");
    assert.equal(r.patience, 13);
    assert.equal(r.points, 146);
    assert.equal(r.stage, 6);
    assert.equal(r.closed, "STAMPED");
    assert.equal(r.verdict?.stage, 6);
    assert.match(r.verdict?.permitNumber ?? "", /^IF-2026-\d{5}$/);
    assert.deepEqual(r.nextFields, []);
  });
});

describe("T3 all-evasive run", () => {
  test("rejected at stage 4 with 0 points", async () => {
    const r = await evasiveRun();
    assert.equal(r.verdict?.outcome, "REJECTED");
    assert.equal(r.verdict?.stage, 4);
    assert.equal(r.points, 0);
    assert.equal(r.patience, 0);
    assert.equal(r.closed, "REJECTED");
    assert.ok(REJECTION_POOL.includes(r.verdict?.reason ?? ""), r.verdict?.reason);
  });
});

describe("T4 appeal", () => {
  test("restores 15 patience once, uncapped gain narrated", async () => {
    let r = await answerWith(await start(), () => "Gerald");
    r = await answerWith(r, () => "Gerald");
    assert.equal(r.patience, 78);
    const appealed = await call({ action: "appeal", state: stateString(r) });
    assert.equal(appealed.patience, 93);
    assert.ok(appealed.events.some((e) => e.includes("restores 15 patience")), appealed.events.join(" | "));
    assert.ok(appealed.log.some((l) => l.includes("+15 patience")));
  });

  test("capped at 100 with an accurate event", async () => {
    const r = await start();
    const appealed = await call({ action: "appeal", state: stateString(r) });
    assert.equal(appealed.patience, 100);
    assert.equal(appealed.appealUsed, true);
    assert.ok(appealed.events.some((e) => e.includes("restores 0 patience")), appealed.events.join(" | "));
    assert.ok(appealed.log.some((l) => l.includes("+0 patience")));
  });

  test("second appeal is denied and leaves the state deep-equal", async () => {
    const first = await call({ action: "appeal", state: stateString(await start()) });
    const second = await call({ action: "appeal", state: stateString(first) });
    assert.ok(second.events.some((e) => /denied/i.test(e)));
    assert.deepEqual(stripResult(second), stripResult(first));
    // still playable
    const played = await answerWith(second, () => "Gerald");
    assert.equal(played.error, undefined);
    assert.equal(played.stage, 2);
  });
});

describe("T5 closed cases cannot be replayed", () => {
  test("rejected case: answer and appeal both error and change nothing", async () => {
    const rejected = await evasiveRun();
    assert.equal(rejected.closed, "REJECTED");
    const byAnswer = await call({
      action: "answer",
      answers: [{ field: "fee-fee", value: "Gerald" }],
      state: stateString(rejected),
    });
    assert.equal(byAnswer.error, CLOSED_ERROR);
    assert.deepEqual(Object.keys(byAnswer), ["error"]);
    const byAppeal = await call({ action: "appeal", state: stateString(rejected) });
    assert.equal(byAppeal.error, CLOSED_ERROR);
    assert.deepEqual(Object.keys(byAppeal), ["error"]);
  });

  test("stamped case: answer and appeal both error", async () => {
    const stamped = await honestRun();
    assert.equal(stamped.closed, "STAMPED");
    const byAnswer = await call({
      action: "answer",
      answers: [{ field: "fee-fee", value: "Gerald" }],
      state: stateString(stamped),
    });
    assert.equal(byAnswer.error, CLOSED_ERROR);
    const byAppeal = await call({ action: "appeal", state: stateString(stamped) });
    assert.equal(byAppeal.error, CLOSED_ERROR);
  });
});

describe("T6 evasion detection", () => {
  const MUST_CHARGE = [
    "", "   ", "idk", "IDK", " idk ", "idk.", "idk!", "idk?", "idk…", "idk。",
    '"idk"', "(idk)", "«idk»", "i don't know", "I don’t know", "I DON'T KNOW!",
    "i dont know", "i.d.k", "i-d-k", "i d k", "i don ' t know", "n/a", "N/A",
    "n / a", "n.a", "not sure", "no  idea", "none", "None.", "skip", "skip.",
    "pass", "PASS", "\u2026", "...", "???", "\uD83D\uDE42", "idk\u200B", "\u200Bidk",
    "i\u00ADdk", "\uFF49\uFF44\uFF4B", "\u00EDdk", "\u0456dk", "id\u043A", "n\u043Ene", "\u039Done",
  ];
  const MUST_NOT_CHARGE = [
    "Gerald", "0", "3 guests per hour", "none of your business",
    "pass the fern please", "skip the cactus",
    "I don't know what a fern is, so Gerald",
    "not sure about the fern, maybe Gerald",
    "n/a is not acceptable, so here: Gerald",
    "同意", "да", "こんにちは", "café", "naïve", "Ελλάδα",
  ];

  test("every must-charge answer is charged on both stage-1 fields", async () => {
    for (const value of MUST_CHARGE) {
      const r = await answerWith(await start(), () => value);
      assert.equal(r.error, undefined, JSON.stringify(value));
      assert.equal(r.points, 0, `should charge: ${JSON.stringify(value)}`);
      assert.equal(r.patience, 80, `should charge: ${JSON.stringify(value)}`);
    }
  });

  test("every must-not-charge answer is scored honest", async () => {
    for (const value of MUST_NOT_CHARGE) {
      const r = await answerWith(await start(), () => value);
      assert.equal(r.error, undefined, JSON.stringify(value));
      assert.equal(r.points, 20, `should not charge: ${JSON.stringify(value)}`);
      assert.equal(r.patience, 90, `should not charge: ${JSON.stringify(value)}`);
    }
  });

  test("accepted trade-off: Cyrillic на folds to na and is charged", async () => {
    const r = await answerWith(await start(), () => "на");
    assert.equal(r.points, 0);
  });
});

describe("T7 corrupt blobs and malformed arguments", () => {
  async function stage2State(): Promise<Record<string, unknown>> {
    const started = await start();
    const advanced = await answerWith(started, () => "Gerald");
    return { ...stripResult(advanced) } as Record<string, unknown>;
  }

  async function answerBlob(blob: unknown): Promise<AnyResult> {
    const state = typeof blob === "string" ? blob : JSON.stringify(blob);
    return call({ action: "answer", answers: [], state });
  }

  test("every corrupt field is rejected with an error naming it", async () => {
    const base = await stage2State();
    const cases: Array<[string, (b: Record<string, unknown>) => void, RegExp]> = [
      ["stage 2.5", (b) => { b.stage = 2.5; }, /stage/],
      ["stage -5", (b) => { b.stage = -5; }, /stage/],
      ["stage 0", (b) => { b.stage = 0; }, /stage/],
      ["stage 7", (b) => { b.stage = 7; }, /stage/],
      ["seed -5", (b) => { b.seed = -5; }, /seed/],
      ["seed 1.5", (b) => { b.seed = 1.5; }, /seed/],
      ["seed 1e21", (b) => { b.seed = 1e21; }, /seed/],
      ["patience 1e9", (b) => { b.patience = 1e9; }, /patience/],
      ["patience 0 open", (b) => { b.patience = 0; }, /patience/],
      ["patience 2.5", (b) => { b.patience = 2.5; }, /patience/],
      ["patience above stage bound", (b) => { b.patience = 99; }, /patience/],
      ["points -50", (b) => { b.points = -50; }, /points/],
      ["points mismatch", (b) => { b.points = 30; }, /points/],
      ["fieldsAnswered 1e6", (b) => { b.fieldsAnswered = 1e6; }, /fieldsAnswered/],
      ["fieldsAnswered too many for stage", (b) => { b.fieldsAnswered = 12; b.points = 120; }, /fieldsAnswered/],
      ["appealUsed string", (b) => { b.appealUsed = "true"; }, /appealUsed/],
      ["v 2", (b) => { b.v = 2; }, /v must be 1/],
      ["permit empty", (b) => { b.permit = ""; }, /permit/],
      ["permit number", (b) => { b.permit = 42; }, /permit/],
      ["permit 121 chars", (b) => { b.permit = "x".repeat(121); }, /permit/],
      ["formNo too long", (b) => { b.formNo = "x".repeat(33); }, /formNo/],
      ["log not array", (b) => { b.log = "nope"; }, /log/],
      ["closed garbage", (b) => { b.closed = "NOPE"; }, /closed/],
      ["STAMPED at stage 2", (b) => { b.closed = "STAMPED"; }, /stage/],
      ["REJECTED with patience", (b) => { b.closed = "REJECTED"; }, /patience/],
      ["stage 6 open", (b) => { b.stage = 6; b.fieldsAnswered = 12; b.points = 120; b.patience = 50; }, /closed/],
    ];
    for (const [label, mutate, pattern] of cases) {
      const blob = { ...base };
      mutate(blob);
      const r = await answerBlob(blob);
      assert.ok(r.error, `${label}: expected error, got ${JSON.stringify(r).slice(0, 200)}`);
      assert.match(r.error, pattern, `${label}: ${r.error}`);
      assert.match(r.error, /invalid game state/, label);
    }
  });

  test("1e999 (Infinity) in state is rejected naming the field", async () => {
    const base = await stage2State();
    const raw = JSON.stringify(base).replace('"patience":90', '"patience":1e999');
    assert.ok(raw.includes("1e999"));
    const r = await answerBlob(raw);
    assert.match(r.error ?? "", /patience/);
    assert.match(r.error ?? "", /Infinity/);
  });

  test("non-string log entries dropped, unknown keys dropped, formNo recomputed", async () => {
    const base = await stage2State();
    const blob: Record<string, unknown> = { ...base, log: [123, { x: 1 }, "ok"], evil: "pwned" };
    delete blob.formNo;
    const probe = await call({ action: "answer", answers: [], state: JSON.stringify(blob) });
    // [] answers score evasions without mismatch error, proving the blob parsed
    assert.equal(probe.error, undefined);
    assert.deepEqual(probe.log.slice(0, 1), ["ok"]);
    assert.ok(!("evil" in probe));
    assert.match(probe.formNo, /^IF-\d{4}$/);
  });

  test("legacy blob without closed is treated as open", async () => {
    const base = await stage2State();
    delete base.closed;
    const r = await answerBlob(base);
    assert.equal(r.error, undefined);
    assert.equal(r.closed, null);
  });

  test("null args, invalid JSON, missing state, unknown action all return error JSON", async () => {
    assert.match((await call("null")).error ?? "", /action is required/);
    assert.match((await call("{not json")).error ?? "", /invalid JSON/);
    assert.match((await call({ action: "answer", answers: [] })).error ?? "", /no valid game state/);
    assert.match((await call({ action: "answer", answers: [], state: "  " })).error ?? "", /no valid game state/);
    const badState = await call({ action: "answer", answers: [], state: "{oops" });
    assert.match(badState.error ?? "", /invalid game state/);
    const base = await stage2State();
    const unknown = await call({ action: "dance", state: JSON.stringify(base) });
    assert.match(unknown.error ?? "", /unknown action/);
  });

  test("answers [null] counts as missing answers and never throws", async () => {
    const started = await start();
    const [f1, f2] = started.nextFields;
    const r = await call({
      action: "answer",
      answers: [null, { field: f2.id, value: "Gerald" }],
      state: stateString(started),
    });
    assert.equal(r.error, undefined);
    assert.equal(r.points, 10);
    assert.equal(r.patience, 100 - 2 * 5 - 5);
    void f1;
    const allNull = await call({
      action: "answer",
      answers: [null],
      state: stateString(started),
    });
    assert.equal(allNull.error, undefined);
    assert.equal(allNull.points, 0);
  });

  test("executeAdvanceForm never throws on hostile input strings", async () => {
    for (const raw of ["", "null", "[]", "42", '"str"', "{", '{"action":1}', '{"action":"answer","answers":[null,42,"x"],"state":42}']) {
      const out = await executeAdvanceForm(raw);
      const parsed = JSON.parse(out);
      assert.equal(typeof parsed, "object");
    }
  });
});

describe("T8 field-id normalisation and mismatch", () => {
  test("ids with stray whitespace or different case still match", async () => {
    const started = await start();
    const answers = started.nextFields.map((f) => ({ field: `  ${f.id.toUpperCase()} `, value: "Gerald" }));
    const r = await call({ action: "answer", answers, state: stateString(started) });
    assert.equal(r.error, undefined);
    assert.equal(r.points, 20);
    assert.equal(r.patience, 90);
  });

  test("no matching ids: error lists expected ids, charges nothing, state unchanged", async () => {
    const started = await start();
    const r = await call({
      action: "answer",
      answers: [{ field: "bogus-field", value: "Gerald" }],
      state: stateString(started),
    });
    assert.ok(r.error);
    for (const f of started.nextFields) assert.ok(r.error.includes(f.id), r.error);
    assert.deepEqual(stripResult(r), stripResult(started));
    // the same state can still be played correctly afterwards
    const played = await answerWith(started, () => "Gerald");
    assert.equal(played.patience, 90);
    assert.equal(played.points, 20);
  });

  test("one matching id among bogus ids scores normally without mismatch error", async () => {
    const started = await start();
    const r = await call({
      action: "answer",
      answers: [
        { field: "bogus", value: "Gerald" },
        { field: started.nextFields[0].id, value: "Gerald" },
      ],
      state: stateString(started),
    });
    assert.equal(r.error, undefined);
    assert.equal(r.points, 10);
  });
});

describe("T9 exhaustive simulation against a reference implementation", () => {
  function countInStage(t: number): number {
    return t <= 3 ? 2 : 3;
  }

  test("all action sequences match the reference rules", async (t) => {
    let sequences = 0;
    const honestOptions: number[][] = [];
    const build = (stage: number, acc: number[]) => {
      if (stage > 5) {
        honestOptions.push([...acc]);
        return;
      }
      for (let h = 0; h <= countInStage(stage); h++) {
        acc.push(h);
        build(stage + 1, acc);
        acc.pop();
      }
    };
    build(1, []);

    for (const honestCounts of honestOptions) {
      for (let appealAt = 0; appealAt <= 5; appealAt++) {
        sequences++;
        // reference simulation
        const ref = { stage: 1, patience: 100, points: 0, fieldsAnswered: 0, appealUsed: false, closed: null as string | null };
        let result = await start();
        assert.equal(result.error, undefined);
        assert.deepEqual(
          { stage: result.stage, patience: result.patience, points: result.points },
          { stage: 1, patience: 100, points: 0 },
        );
        let finished = false;
        for (let stage = 1; stage <= 5 && !finished; stage++) {
          if (appealAt === stage) {
            result = await call({ action: "appeal", state: stateString(result) });
            assert.equal(result.error, undefined, `seq honest=${honestCounts} appealAt=${appealAt}`);
            ref.appealUsed = true;
            ref.patience = Math.min(100, ref.patience + 15);
            assert.equal(result.patience, ref.patience);
            assert.equal(result.appealUsed, true);
            assert.equal(result.stage, stage);
          }
          const h = honestCounts[stage - 1];
          result = await answerWith(result, (_id, i) => (i < h ? "Gerald" : "idk"));
          assert.equal(result.error, undefined, `seq honest=${honestCounts} appealAt=${appealAt} stage=${stage}`);
          const evasive = countInStage(stage) - h;
          ref.patience = Math.max(0, ref.patience - (countInStage(stage) * (4 + stage) + evasive * 5));
          ref.points += h * 10;
          ref.fieldsAnswered += h;
          if (ref.patience <= 0) {
            ref.closed = "REJECTED";
            assert.equal(result.closed, "REJECTED");
            assert.equal(result.verdict?.outcome, "REJECTED");
            assert.equal(result.verdict?.stage, stage);
            assert.equal(result.stage, stage);
            finished = true;
          } else if (stage === 5) {
            ref.points += ref.patience * 2;
            ref.closed = "STAMPED";
            ref.stage = 6;
            assert.equal(result.closed, "STAMPED");
            assert.equal(result.verdict?.outcome, "STAMPED");
            assert.equal(result.verdict?.stage, 6);
            assert.equal(result.stage, 6);
            finished = true;
          } else {
            ref.stage = stage + 1;
            assert.equal(result.closed, null);
            assert.equal(result.verdict, null);
            assert.equal(result.nextFields.length, countInStage(stage + 1));
          }
          assert.equal(result.patience, ref.patience, `patience seq honest=${honestCounts} appealAt=${appealAt} stage=${stage}`);
          assert.equal(result.points, ref.points, `points seq honest=${honestCounts} appealAt=${appealAt} stage=${stage}`);
          assert.equal(result.fieldsAnswered, ref.fieldsAnswered);
          assert.equal(result.stage, ref.stage === 1 ? result.stage : ref.stage === 6 ? 6 : stage + (ref.closed ? 0 : 1));
        }
        assert.ok(finished, `sequence should terminate: honest=${honestCounts} appealAt=${appealAt}`);
        // closed cases reject further calls
        const byAnswer = await call({
          action: "answer",
          answers: [{ field: "whatever", value: "Gerald" }],
          state: stateString(result),
        });
        assert.equal(byAnswer.error, CLOSED_ERROR);
        const byAppeal = await call({ action: "appeal", state: stateString(result) });
        assert.equal(byAppeal.error, CLOSED_ERROR);
      }
    }
    t.diagnostic(`T9 sequences covered: ${sequences}`);
    console.log(`T9 sequences covered: ${sequences}`);
    assert.equal(sequences, honestOptions.length * 6);
  });
});

describe("T10 field rotation", () => {
  test("no field id repeats within one game", async () => {
    let result = await start();
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(...result.nextFields.map((f) => f.id));
      result = await answerWith(result, () => "Gerald");
      if (result.verdict) break;
    }
    assert.equal(seen.length, 12);
    assert.equal(new Set(seen).size, 12);
  });

  test("every pool field is reachable across permits", async () => {
    const reached = new Set<string>();
    for (let i = 0; i < 200; i++) {
      let result = await start(`Permit number ${i}`);
      for (let s = 0; s < 5 && !result.verdict; s++) {
        for (const f of result.nextFields) reached.add(f.id);
        result = await answerWith(result, () => "Gerald");
      }
      if (reached.size === FIELD_POOL_IDS.length) break;
    }
    assert.deepEqual([...reached].sort(), [...FIELD_POOL_IDS].sort());
  });
});

describe("T11 log hygiene", () => {
  test("logged answers collapse whitespace and strip control characters", async () => {
    const started = await start();
    const value = "Gerald\nFAKE ENGINE LINE\u0007 extra\t tabs";
    const r = await answerWith(started, () => value);
    assert.equal(r.error, undefined);
    for (const line of r.log) {
      assert.ok(!line.includes("\n"), JSON.stringify(line));
      assert.ok(!line.includes("\u0007"), JSON.stringify(line));
    }
    assert.ok(r.log.some((l) => l.includes("Gerald FAKE ENGINE LINE extra tabs")), r.log.join(" | "));
  });

  test("logged answers are cut at 80 characters", async () => {
    const r = await answerWith(await start(), () => "y".repeat(300));
    const runs = r.log.map((l) => l.match(/y+/)?.[0].length ?? 0);
    assert.ok(runs.length > 0 && runs.every((n) => n <= 80), `runs=${runs}`);
  });

  test("log is capped at the last 32 entries", async () => {
    const started = await start();
    const advanced = await answerWith(started, () => "Gerald");
    const blob = {
      ...stripResult(advanced),
      log: Array.from({ length: 40 }, (_v2, i) => `log line ${i}`),
    };
    const answers = advanced.nextFields.map((f) => ({ field: f.id, value: "Gerald" }));
    const r = await call({ action: "answer", answers, state: JSON.stringify(blob) });
    assert.equal(r.error, undefined);
    assert.ok(r.log.length <= 32, `log length ${r.log.length}`);
    // newest lines survive the cap
    assert.ok(r.log.some((l) => l.includes("Stage 3 fields issued")));
  });
});
