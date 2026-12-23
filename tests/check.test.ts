import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { DenyProofError, expectDeniedWithoutEffects, watchCalls } from "denyproof";
import type { DenialCheck, Outcome } from "denyproof";

const refused = {
  action: () => 403,
  denied: r => r.kind === "returned" && r.value === 403,
  watch: [() => 0]
} satisfies DenialCheck<number>;

describe("denial specificity", () => {
  it("executes once between asynchronous observations and infers the response type", async () => {
    const order: string[] = [];
    const proof = await expectDeniedWithoutEffects({
      action: async () => { order.push("action"); return { status: 403 }; },
      denied: async r => {
        expectTypeOf(r).toEqualTypeOf<Outcome<{status: number}>>();
        return r.kind === "returned" && r.value.status === 403;
      },
      watch: [async () => { order.push("db"); return []; }, () => { order.push("queue"); return 0; }],
    });
    expect(proof).toEqual({ outcome: "returned", watchers: 2, checkpoints: 2 });
    expect(order).toEqual(["db", "queue", "action", "db", "queue"]);
  });

  it("accepts a matching synchronous exception", async () => {
    const denial = new Error("only owners can edit");
    await expect(expectDeniedWithoutEffects({
      ...refused,
      action: () => { throw denial; },
      denied: r => r.kind === "threw" && r.error === denial,
    })).resolves.toMatchObject({ outcome: "threw" });
  });

  it("rejects a runtime failure even though no effect was observed", async () => {
    await expect(expectDeniedWithoutEffects({
      ...refused,
      action: async () => { throw new TypeError("unavailable"); },
    })).rejects.toMatchObject({ issues: [{ code: "DENIAL_NOT_MATCHED" }] });
  });

  it("rejects an unexpected success even when reads match", async () => {
    await expect(expectDeniedWithoutEffects({ ...refused, action: () => 200 }))
      .rejects.toMatchObject({ issues: [{ code: "DENIAL_NOT_MATCHED" }] });
  });

  it("requires literal true from an untyped matcher", async () => {
    await expect(expectDeniedWithoutEffects({
      ...refused,
      // @ts-expect-error The runtime gate protects JS callers too.
      denied: () => "denied",
    })).rejects.toMatchObject({ issues: [{ code: "DENIAL_NOT_MATCHED" }] });
  });

  it("does not execute an action with empty, incomplete or malformed checks", async () => {
    const action = vi.fn();
    const invalid = [
      { watch: [] }, { watch: [42] }, { watch: Array(2) }, { settle: true }, { denied: undefined }
    ];
    for (const config of invalid) {
      await expect(expectDeniedWithoutEffects({
        ...refused, ...config, action,
      } as unknown as DenialCheck<void>)).rejects.toMatchObject({
        issues: [{ code: "INVALID_CONFIGURATION" }],
      });
    }
    expect(action).not.toHaveBeenCalled();
  });
});

describe("observation windows", () => {
  it("detects an in-place edit with the same row count and unchanged object identity", async () => {
    const data = [{ role: "member" }];
    await expect(expectDeniedWithoutEffects({
      ...refused, action: () => { data[0]!.role = "owner"; return 403; }, watch: [() => data],
    })).rejects.toMatchObject({ issues: [{ code: "EFFECT_OBSERVED", watcher: 1, stage: "after" }] });
  });

  it("records both an unexpected response and changed spy count", async () => {
    const send = vi.fn();
    send("fixture setup");
    await expect(expectDeniedWithoutEffects({
      ...refused,
      action: () => { send("message"); return 202; },
      watch: [() => [], watchCalls(send)],
    })).rejects.toMatchObject({ issues: [
      { code: "EFFECT_OBSERVED", watcher: 2, stage: "after" },
      { code: "DENIAL_NOT_MATCHED" },
    ] });
  });

  it("detects delayed work after fake timers are drained", async () => {
    vi.useFakeTimers();
    try {
      const queue: string[] = [];
      await expect(expectDeniedWithoutEffects({
        ...refused,
        action: () => { setTimeout(() => queue.push("delayed"), 50); return 403; },
        watch: [() => queue],
        settle: () => vi.runAllTimersAsync(),
      })).rejects.toMatchObject({ issues: [
        { code: "EFFECT_OBSERVED", watcher: 1, stage: "settled" },
      ] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves evidence of an immediate effect even when settlement restores state", async () => {
    let count = 1;
    await expect(expectDeniedWithoutEffects({
      ...refused,
      action: () => { count++; return 403; },
      watch: [() => count],
      settle: () => { count--; },
    })).rejects.toMatchObject({ issues: [
      { code: "EFFECT_OBSERVED", watcher: 1, stage: "after" },
    ] });
  });

  it("reads all configured watchers after an observation error", async () => {
    let done = false;
    await expect(expectDeniedWithoutEffects({
      ...refused,
      action: () => { done = true; return 403; },
      watch: [() => { if (done) throw Error(); return 0; }, () => done],
    })).rejects.toMatchObject({ issues: [
      { code: "OBSERVATION_FAILED", watcher: 1, stage: "after" },
      { code: "EFFECT_OBSERVED", watcher: 2, stage: "after" },
    ] });
  });

  it("reports failures without copying application values, errors or arguments", async () => {
    const marker = "synthetic-private-marker";
    const send = vi.fn();
    let failure: unknown;
    try {
      await expectDeniedWithoutEffects({
        action: () => { send(marker); throw Error(marker); },
        denied: () => { throw Error(marker); },
        watch: [() => ({ marker }), watchCalls(send)],
        settle: async () => { throw Error(marker); },
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(DenyProofError);
    if (!(failure instanceof DenyProofError)) throw Error("Expected a typed error");
    expect(failure.issues.map(i => i.code)).toEqual([
      "EFFECT_OBSERVED", "MATCHER_FAILED", "SETTLE_FAILED", "EFFECT_OBSERVED"
    ]);
    expect(failure.cause).toBeUndefined();
    expect([failure.message, failure.stack, JSON.stringify(failure)].join("")).not.toContain(marker);
  });

  it("keeps a clean three-checkpoint proof free of raw values", async () => {
    const send = vi.fn();
    const proof = await expectDeniedWithoutEffects({
      ...refused, watch: [() => ({ value: 54n }), watchCalls(send)], settle: async () => {},
    });
    expect(proof).toEqual({ outcome: "returned", watchers: 2, checkpoints: 3 });
  });

  it("does not run an action when a baseline query rejects", async () => {
    const action = vi.fn(() => 403);
    await expect(expectDeniedWithoutEffects({
      ...refused, action, watch: [async () => { throw new Error("private"); }],
    })).rejects.toMatchObject({
      issues: [{ code: "OBSERVATION_FAILED", watcher: 1, stage: "before" }],
    });
    expect(action).not.toHaveBeenCalled();
  });
});
