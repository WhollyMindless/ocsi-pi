import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseLine } from "../node_modules/opencode-self-improvement/src/core/logfmt/format.ts";

// Each child owns a fresh store. Read every day in case a turn crosses UTC midnight.
export function readEvidenceLog() {
  const dir = join(process.env.OPENCODE_MEMORY_DIR!, "evidence");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(file => file.endsWith(".logfmt")).sort()
    .flatMap(file => readFileSync(join(dir, file), "utf8").split("\n"))
    .map(line => parseLine(line)).filter(row => row !== null);
}
