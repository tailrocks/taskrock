import { stat } from "node:fs/promises";
import { dirname } from "node:path";

export async function checkOutput(root: string, output: string) {
  const target = await stat(output, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!target) return;
  for (let dir = root; ; dir = dirname(dir)) {
    const ancestor = await stat(dir, { bigint: true });
    if (ancestor.dev === target.dev && ancestor.ino === target.ino) {
      throw new Error("Build output cannot contain the project");
    }
    if (dir === dirname(dir)) return;
  }
}
