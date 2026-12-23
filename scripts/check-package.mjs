// Exercise the packed ESM and declarations in a fresh consumer with no dependencies.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "denyproof-"));
const node = process.execPath;
const npm = process.env.npm_execpath;
try {
  const listing = JSON.parse(execFileSync(node, [
    npm, "pack", "--pack-destination", dir, "--json", "--silent",
  ], { encoding: "utf8" }))[0];
  assert.deepEqual(listing.files.map(f => f.path).sort(), [
    "README.md", "SECURITY.md", "dist/index.d.ts", "dist/index.js",
    "dist/snapshot.d.ts", "dist/snapshot.js", "package.json",
  ]);
  writeFileSync(join(dir, "package.json"), '{"type":"module","private":true}');
  const options = { cwd: dir, stdio: "inherit" };
  execFileSync(node, [
    npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", "--offline", "--silent",
    "./" + listing.filename,
  ], options);
  writeFileSync(join(dir, "consumer.ts"), `
    import { expectDeniedWithoutEffects, DenyProofError, type Proof } from "denyproof";
    const clean: Proof = await expectDeniedWithoutEffects({
      action: async () => ({ status: 403 }),
      watch: [() => [{ id: 12n }]],
      denied: r => r.kind === "returned" && r.value.status === 403,
    });
    if (clean.watchers !== 1) throw Error("Expected one observer");
    let count = 0;
    try {
      await expectDeniedWithoutEffects({
        action: () => { count++; return 403; },
        watch: [() => count],
        denied: r => r.kind === "returned" && r.value === 403,
      });
      throw Error("A change was missed");
    } catch (e) {
      if (!(e instanceof DenyProofError) || e.issues[0]?.code !== "EFFECT_OBSERVED") throw e;
    }
  `);
  execFileSync(node, [resolve("node_modules/typescript/bin/tsc"),
    "--strict", "--module", "NodeNext", "--target", "ES2022", "consumer.ts"], options);
  execFileSync(node, ["consumer.js"], options);
  console.log(listing.filename, listing.files.length, "allowlisted files. Fresh consumer passed.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
