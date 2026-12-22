/** Runs the Python tests of gt-launchers.py (gt_launchers_test.py). Skipped where there is no python3. */
import { spawn, spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const python = process.platform === "linux" && spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 9))"]).status === 0;

describe.skipIf(!python)("gt-launchers.py", () => {
  it("passes its Python tests", async () => {
    const child = spawn("python3", ["-B", "-m", "unittest", "gt_launchers_test"], { cwd: dirname(fileURLToPath(import.meta.url)) });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const code = await new Promise((done) => child.on("close", done));
    expect(code, output).toBe(0);
  }, 120_000);
});
