import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";

export async function checkOutput(root: string, output: string) {
  const target = await realpath(output).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!target) return;
  const project = relative(target, await realpath(root));
  if (!isAbsolute(project) && project !== ".." && !project.startsWith(".." + sep)) {
    throw new Error("Build output cannot contain the project");
  }
}
