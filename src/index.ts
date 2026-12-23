import { capture } from "./snapshot.js";

type Awaitable<T> = T | PromiseLike<T>;
export type Outcome<T> =
  | { readonly kind: "returned"; readonly value: T }
  | { readonly kind: "threw"; readonly error: unknown };

export type Watch = () => Awaitable<unknown>;

export interface DenialCheck<T> {
  /** Executes once, after all baseline readers succeed. */
  action: () => Awaitable<T>;
  /** Match the precise application refusal. An arbitrary exception is not sufficient. */
  denied: (outcome: Outcome<T>) => Awaitable<boolean>;
  /** Ordered, nonempty, read-only observations. Numbered from one in failures. */
  watch: readonly Watch[];
  /** Optional deterministic barrier, e.g. flush the fixture's scheduled work. */
  settle?: () => Awaitable<unknown>;
}

export type Issue =
  | { code: "INVALID_CONFIGURATION" | "DENIAL_NOT_MATCHED" | "MATCHER_FAILED" | "SETTLE_FAILED" }
  | { code: "OBSERVATION_FAILED"; watcher: number; stage: "before" | "after" | "settled" }
  | { code: "EFFECT_OBSERVED"; watcher: number; stage: "after" | "settled" };

export interface Proof {
  readonly outcome: "returned" | "threw";
  readonly watchers: number;
  readonly checkpoints: 2 | 3;
}

/** Contains no observed values, application errors, call arguments, or user-provided labels. */
export class DenyProofError extends Error {
  constructor(readonly issues: readonly Issue[]) {
    super(issues.map(i => "watcher" in i
      ? i.code + " at watcher " + i.watcher + " (" + i.stage + ")" : i.code).join(", "));
    this.name = "DenyProofError";
  }
}

/** Observe a Vitest-compatible spy without capturing its arguments. */
export function watchCalls(spy: { readonly mock: { readonly calls: readonly unknown[] } }): Watch {
  return () => {
    const calls = spy.mock.calls;
    if (!Array.isArray(calls)) throw new TypeError();
    return calls.length;
  };
}

export async function expectDeniedWithoutEffects<T>(check: DenialCheck<T>): Promise<Proof> {
  const { action, denied, watch, settle } = check ?? {};
  if (typeof action !== "function" || typeof denied !== "function" ||
      !Array.isArray(watch) || !watch.length || [...watch].some(w => typeof w !== "function") ||
      (settle !== undefined && typeof settle !== "function")) {
    throw new DenyProofError([{ code: "INVALID_CONFIGURATION" }]);
  }

  const readers: Watch[] = [...watch];
  const issues: Issue[] = [];
  const baseline: string[] = [];
  // Serial reads also suit fixture databases that only allow one transaction at a time.
  async function observe(stage: "before" | "after" | "settled") {
    for (const [index, read] of readers.entries()) {
      try {
        const snapshot = capture(await read());
        if (stage === "before") baseline[index] = snapshot;
        else if (snapshot !== baseline[index]) {
          issues.push({ code: "EFFECT_OBSERVED", watcher: index + 1, stage });
        }
      } catch {
        issues.push({ code: "OBSERVATION_FAILED", watcher: index + 1, stage });
      }
    }
  }

  await observe("before");
  if (issues.length) throw new DenyProofError(issues);

  let result: Outcome<T>;
  try {
    result = { kind: "returned", value: await action() };
  } catch (error) {
    result = { kind: "threw", error };
  }
  const outcome = result.kind;
  await observe("after");
  try {
    if (await denied(result) !== true) issues.push({ code: "DENIAL_NOT_MATCHED" });
  } catch {
    issues.push({ code: "MATCHER_FAILED" });
  }

  if (settle) {
    try {
      await settle();
    } catch {
      issues.push({ code: "SETTLE_FAILED" });
    }
    await observe("settled");
  }

  if (issues.length) throw new DenyProofError(issues);
  return { outcome, watchers: readers.length, checkpoints: settle ? 3 : 2 };
}
