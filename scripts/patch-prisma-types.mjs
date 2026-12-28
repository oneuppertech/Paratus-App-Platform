// All money columns are BIGINT kobo. src/server/db.ts converts BIGINT results to safe-integer
// `number`s at runtime; this makes the generated result types agree. Inputs already accept both.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = "src/generated/prisma";
let patched = 0;
for (const dir of [root, join(root, "models")]) {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".ts")) continue;
    const file = join(dir, name);
    const before = readFileSync(file, "utf8");
    const after = before.replace(/: bigint(?! \| number)/g, ": number");
    if (after !== before) {
      writeFileSync(file, after);
      patched++;
    }
  }
}
console.log(`Patched BIGINT result types in ${patched} generated files`);
