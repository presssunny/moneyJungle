import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.resolve(__dirname, "..");
// Built, not written, so this file never matches itself.
const FIXTURE_PATH_LITERAL = new RegExp(`["'\`][^"'\`\\n]*${["tests", "fixtures"].join("/")}`);

function testFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(full);
    return entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("fixture access", () => {
  // A suite that builds its own fixture path bypasses hasFixture and fails instead of skipping on a clone without them.
  it("every test reaches the real bank files only through testing/fixtures", () => {
    const offenders = testFiles(SRC_DIR)
      .filter((file) => FIXTURE_PATH_LITERAL.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC_DIR, file));
    expect(offenders).toEqual([]);
  });
});
