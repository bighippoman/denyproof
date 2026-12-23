import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { expectDeniedWithoutEffects, DenyProofError } from "denyproof";

async function run(scenario) {
  const rows = [{ title: "Budget" }];
  const outbox = [];
  const tasks = [];
  try {
    const proof = await expectDeniedWithoutEffects({
      action: () => {
        if (scenario === "Edited record") rows[0].title = "Changed";
        if (scenario === "Delayed notification") tasks.push(() => outbox.push("scheduled"));
        if (scenario === "Service error") throw Error("Unexpected failure");
        return { status: 403 };
      },
      denied: r => r.kind === "returned" && r.value.status === 403,
      watch: [() => rows, () => outbox],
      settle: () => { for (const task of tasks) task(); }
    });
    return { scenario, verdict: "pass", proof };
  } catch (e) {
    if (!(e instanceof DenyProofError)) throw e;
    return { scenario, verdict: "fail", issues: e.issues };
  }
}

const cases = ["Clean refusal", "Edited record", "Delayed notification", "Service error"];
const report = {
  dataset: "Synthetic. Watcher 1 observes documents. Watcher 2 observes the outbox.",
  results: await Promise.all(cases.map(run)),
};
if (process.argv.includes("--check")) {
  assert.deepEqual(report, JSON.parse(readFileSync("examples/report.json", "utf8")));
  console.log("All four demonstration outcomes match the sample report.");
} else {
  console.log(JSON.stringify(report, null, 2));
}
