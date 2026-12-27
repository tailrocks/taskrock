import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { checkOutput } from "./build-output";

test("a project and its ancestors cannot be cleaned as build output, even through a link", async () => {
  const dir = await mkdtemp(join(import.meta.dir, "path-"));
  try {
    const project = join(dir, "project");
    const link = join(dir, "alias");
    const output = join(project, "dist");
    await mkdir(project);
    await symlink(dir, link, "junction");
    for (const path of [project, dir, link, join(link, "project")]) {
      await expect(checkOutput(project, path)).rejects.toThrow("cannot contain the project");
    }
    await checkOutput(project, output);
    await mkdir(output);
    await checkOutput(project, output);
  } finally {
    await rm(dir, { recursive: true });
  }
});
