import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { expectDeniedWithoutEffects } from "denyproof";

it("detects a changed value even if the SQLite row count stays constant", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE drafts(id INTEGER PRIMARY KEY, title TEXT)");
    db.prepare("INSERT INTO drafts VALUES (?, ?)").run(1, "Draft");
    const read = db.prepare("SELECT id, title FROM drafts ORDER BY id");
    await expect(expectDeniedWithoutEffects({
      action: () => {
        // Simulate a write before a refusal. The report should never contain the title.
        db.prepare("UPDATE drafts SET title = ? WHERE id = ?").run("Changed", 1);
        return { status: 403 };
      },
      denied: r => r.kind === "returned" && r.value.status === 403,
      watch: [() => read.all()],
    })).rejects.toMatchObject({ issues: [
      { code: "EFFECT_OBSERVED", watcher: 1, stage: "after" }
    ] });
  } finally {
    db.close();
  }
});
