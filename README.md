# DenyProof

A TypeScript assertion for access-control tests. Check that a request received the expected refusal **and** that the observed database, queue and outbound calls stayed unchanged.

A response code alone cannot tell you whether an application changed a record or queued an email before refusing an edit. DenyProof runs the action once, compares state by value and reports which observation changed. Its runtime has no dependencies.

## Try it locally

Use Node.js 24 and npm. The examples use fictional records and in-memory databases. They need no account, keys or deployment.

```sh
npm ci --ignore-scripts
npm run demo
npm run verify
```

The demo intentionally produces one passing and three failing **application** outcomes. The verification command checks those results, runs the tests, builds the package and installs it in a fresh offline consumer.

| Demo case | Response | What the assertion sees |
| --- | --- | --- |
| Clean refusal | 403 | Documents and outbox unchanged at both checks |
| Edited record | 403 | A field changed even though the row count stayed the same |
| Delayed notification | 403 | A new outbox item appears only after scheduled work runs |
| Service error | Exception | The application never returned the expected refusal |

See the [generated report](https://github.com/bighippoman/denyproof/blob/v0.1.0/examples/report.json) and [demo code](https://github.com/bighippoman/denyproof/blob/v0.1.0/scripts/demo.mjs). Watcher numbers refer to positions in the observation list, starting at one.

## Use it in another project

Install the tested [GitHub release](https://github.com/bighippoman/denyproof/releases/tag/v0.1.0) as a development dependency. The versioned tarball includes the ESM runtime and TypeScript declarations.

```sh
npm install --save-dev https://github.com/bighippoman/denyproof/releases/download/v0.1.0/denyproof-0.1.0.tgz
```

In a Vitest test, use a fresh fixture per case. This example is self-contained.

```ts
import { it, vi } from "vitest";
import { expectDeniedWithoutEffects, watchCalls } from "denyproof";

it("refuses an edit without notifying the owner", async () => {
  const document = { owner: "alba", title: "Draft" };
  const notify = vi.fn();
  function rename(actor: string) {
    if (document.owner !== actor) return { status: 403 };
    document.title = "New title";
    notify();
    return { status: 200 };
  }

  await expectDeniedWithoutEffects({
    action: () => rename("bea"),
    denied: r => r.kind === "returned" && r.value.status === 403,
    watch: [() => document, watchCalls(notify)],
  });
});
```

Pair each refusal with an allowed operation that changes the same watched state. A passing refusal against an empty fixture gives little confidence. The [Convex tests](https://github.com/bighippoman/denyproof/blob/v0.1.0/examples/convex/documents.test.ts) do both and demonstrate a detected side effect. The [SQLite example](https://github.com/bighippoman/denyproof/blob/v0.1.0/examples/sqlite.test.ts) checks complete rows in a deterministic order.

## How it works

```mermaid
flowchart LR
  A[Read baseline] --> B[Run one action]
  B --> C[Read again]
  C --> D[Match return or exception]
  D --> E{Settlement hook?}
  E -- Yes --> F[Drain scheduled work]
  F --> G[Read final state]
  G --> H[Report observations]
  E -- No --> H
```

| Input | Contract |
| --- | --- |
| `action` | Synchronous or asynchronous operation. Executes once after a successful baseline. |
| `denied` | Predicate on a returned value or thrown error. Must yield exactly `true`. Use a specific status, error type or refusal code. |
| `watch` | Nonempty array of side-effect-free readers. Each returns the state to compare. Readers run sequentially. |
| `settle` | Optional hook to drain scheduled work in a controlled fixture. Enables a third observation against the original baseline. |

For a throwing API, a suitable predicate might be `r => r.kind === "threw" && r.error instanceof AccessDeniedError` using your own error class. Treat unrelated exceptions as failures. For delayed work, use a deterministic scheduler hook such as `settle: () => vi.runAllTimersAsync()` with Vitest fake timers. Restore real timers in a `finally` block.

### Snapshots

DenyProof captures plain records, dense arrays, strings, booleans, numbers, bigints and null by value. Record key order is immaterial. Array order matters. Nested `undefined` is distinct from an absent key. A top-level `undefined` fails the read to catch a forgotten return.

Readers should project dates, binary data, classes, maps and sets to plain values. Accessor properties, symbols, hidden properties, cycles and sparse arrays are unsupported. The limits are 100,000 visited values and 64 levels below each snapshot root. Keep fixtures small. Use a fixed sort order and exclude volatile timestamps only if they have no bearing on the property under test.

### Results and limits

Success returns `{ outcome, watchers, checkpoints }`. A failure throws a `DenyProofError` with a structured `issues` array.

| Code | Meaning |
| --- | --- |
| `INVALID_CONFIGURATION` | A required callback is missing or the watch list is invalid. |
| `OBSERVATION_FAILED` | A reader failed or returned an unsupported snapshot. A baseline failure prevents the action. |
| `DENIAL_NOT_MATCHED` | The result failed the expected refusal predicate. |
| `MATCHER_FAILED` | The predicate threw or rejected. |
| `SETTLE_FAILED` | The scheduler hook failed. The final read was still attempted. |
| `EFFECT_OBSERVED` | The numbered watcher's state differed at the indicated checkpoint. |

Each difference is reported at each checkpoint where it appears. Two findings can describe one persistent change. `watchCalls` compares call counts. A spy must remain installed and its history must stay intact throughout the check.

**Scope:** a passing assertion covers only the selected state and times. A transient write followed by a rollback between observations, an uninstrumented external service or a task that runs later can go unseen. Readers do not provide a cross-database atomic snapshot. See the [threat model](https://github.com/bighippoman/denyproof/blob/v0.1.0/SECURITY.md).

## Verification

`npm run verify` builds ESM and declarations, checks the TypeScript examples, runs 39 tests across four files, checks the four demo outcomes and validates the seven-file tarball in an isolated consumer. The [CI workflow](https://github.com/bighippoman/denyproof/blob/v0.1.0/.github/workflows/verify.yml) runs the same command with read-only repository access.
