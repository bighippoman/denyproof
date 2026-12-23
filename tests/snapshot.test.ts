import { expect, it, vi } from "vitest";
import { expectDeniedWithoutEffects, type DenialCheck } from "denyproof";

const opts = {
  action: () => 403,
  denied: r => r.kind === "returned" && r.value === 403,
} satisfies Omit<DenialCheck<number>, "watch">;
it("compares record keys without regard to insertion order", async () => {
  let i = 0;
  await expect(expectDeniedWithoutEffects({
    ...opts,
    watch: [() => i++ ? { value: 1, more: false } : { more: false, value: 1 }],
  })).resolves.toMatchObject({watchers: 1});
});

for (const [label, a, b] of [
  ["missing key", { optional: undefined }, {}],
  ["numeric types", [1], [1n]],
  ["negative zero", 0, -0],
  ["array order", [1, 2], [2, 1]],
  ["quoted values", ["a,b"], ["a", "b"]],
  ["special numbers", NaN, null],
  ["distinct record keys", { "a:b": "c" }, { a: "b:c" }],
  ["numeric string", "12n", 12n],
] as const) {
  it("preserves " + label, async () => {
    let i = 0;
    await expect(expectDeniedWithoutEffects({ ...opts, watch: [() => i++ ? b : a] }))
      .rejects.toMatchObject({ issues: [{ code: "EFFECT_OBSERVED" }] });
  });
}

const cycle: unknown[] = [];
cycle.push(cycle);
for (const [label, value] of [
  ["missing snapshot", undefined],
  ["cycle", cycle],
  ["sparse array", Array(1)],
  ["map", new Map()],
  ["hidden key", Object.defineProperty({}, "state", {value: 2})],
  ["symbol key", { [Symbol()]: true }],
  ["date", new Date(0)],
  ["class instance", new class { state = 1; }()],
  ["function", () => 1],
  ["abnormally large array", Array(100_001).fill(null)],
  ["deep nesting", Array(66).fill(0).reduce(x => [x], {})],
] as const) {
  it("refuses to silently ignore a " + label, async () => {
    const action = vi.fn(opts.action);
    await expect(expectDeniedWithoutEffects({ ...opts, action, watch: [() => value] }))
      .rejects.toMatchObject({ issues: [{ code: "OBSERVATION_FAILED", stage: "before" }] });
    expect(action).not.toHaveBeenCalled();
  });
}

it("does not execute ordinary accessor properties during comparison", async () => {
  const getter = vi.fn();
  const state = Object.defineProperty({}, "state", { enumerable: true, get: getter });
  await expect(expectDeniedWithoutEffects({ ...opts, watch: [() => state] }))
    .rejects.toMatchObject({ issues: [{ code: "OBSERVATION_FAILED" }] });
  expect(getter).not.toHaveBeenCalled();
});
