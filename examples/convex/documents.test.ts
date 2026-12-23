// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { expectDeniedWithoutEffects } from "denyproof";
import { rename } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob(["./documents.ts", "./_generated/*.ts"]);

async function fixture() {
  const t = convexTest(schema, modules);
  const id = await t.run(ctx =>
    ctx.db.insert("documents", { owner: "alba", title: "Draft" })
  );
  const as = (subject: string) =>
    t.withIdentity({ subject }).mutation(rename, { id, title: "Revised" });
  const documents = () => t.run(ctx => ctx.db.query("documents").collect());
  const outbox = () => t.run(ctx => ctx.db.query("outbox").collect());
  return { as, documents, outbox, id };
}

it("refuses another user's edit with no document or outbox change", async () => {
  const f = await fixture();
  const proof = await expectDeniedWithoutEffects({
    action: () => f.as("bea"),
    denied: r => r.kind === "returned" && r.value === "forbidden",
    watch: [f.documents, f.outbox],
  });
  expect(proof.watchers).toBe(2);
});

it("allows the owner to edit and produces the expected outbox record", async () => {
  const f = await fixture();
  expect(await f.as("alba")).toBe("saved");
  expect(await f.documents()).toMatchObject([{ title: "Revised" }]);
  expect(await f.outbox()).toMatchObject([{ documentId: f.id }]);
});

it("detects an outbox change even when the caller receives the expected response", async () => {
  const f = await fixture();
  await expect(expectDeniedWithoutEffects({
    action: async () => {
      // Exercise both readers with a known write in this isolated fixture.
      await f.as("alba");
      return "forbidden";
    },
    denied: r => r.kind === "returned" && r.value === "forbidden",
    watch: [f.documents, f.outbox],
  })).rejects.toMatchObject({ issues: [
    { code: "EFFECT_OBSERVED", watcher: 1, stage: "after" },
    { code: "EFFECT_OBSERVED", watcher: 2, stage: "after" },
  ] });
});
