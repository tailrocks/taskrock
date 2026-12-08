// A test server over the real plan data, with its own config and review stores in a temp folder.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { loadConfig } from "../server/config";
import { PlanPayload, ReviewFile } from "../src/schema";

export const ROOT = join(import.meta.dir, "..");
/** The plan files the tests run on: a pinned copy, so a plan that is being regenerated elsewhere cannot change a result. */
export const DATA = join(ROOT, "test/data");
export const ORIGIN = "http://127.0.0.1:4999";

export interface TestServer {
  readonly dir: string;
  readonly store: string;
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** A browser-like fetch: same origin, as the page sends it. */
  readonly page: (url: string, init?: RequestInit) => Promise<Response>;
  readonly logs: string[];
  close(): void;
}

/** `copyData` copies the plan files too, so a test can change them. */
export async function testServer(o: { copyData?: boolean; storeText?: string; applied?: boolean } = {}): Promise<TestServer> {
  const dir = mkdtempSync(join(tmpdir(), "taskrock-review-test-"));
  const data = (f: string): string => {
    if (!o.copyData) return join(DATA, f);
    cpSync(join(DATA, f), join(dir, f.replace(/\//g, "_")));
    return join(dir, f.replace(/\//g, "_"));
  };
  const store = join(dir, "rv.json");
  if (o.storeText !== undefined) await Bun.write(store, o.storeText);
  const config = { datasets: [{ id: "demo", name: "demo", review: data("review.next.json"), proposal: data("proposal.json"), content: data("content/demo.json"), reviews: store, ...(o.applied ? { applied: join(dir, "applied.json") } : {}) }] };
  await Bun.write(join(dir, "config.json"), JSON.stringify(config));
  const logs: string[] = [];
  const app = await createApp({ config: await loadConfig(join(dir, "config.json")), dev: true, log: (m) => logs.push(m) });
  const call = (path: string, init?: RequestInit): Promise<Response> => app.fetch(new Request(new URL(path, ORIGIN), init));
  return {
    dir,
    store,
    logs,
    fetch: call,
    page: (url, init) => {
      const headers = new Headers(init?.headers);
      if (init?.method && init.method !== "GET") headers.set("origin", ORIGIN);
      return app.fetch(new Request(new URL(url, ORIGIN), { ...init, headers }));
    },
    close: () => {
      void app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const json = (body: unknown, method = "PUT"): RequestInit => ({ method, headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) });

/** The ids of the first `n` issues of the plan file that are tasks. */
export async function taskIds(n: number): Promise<string[]> {
  const f = ReviewFile.parse(await Bun.file(join(DATA, "review.next.json")).json());
  return f.issues.filter((i) => i.type === "Task").slice(0, n).map((i) => `${i.plan}/${i.key}`);
}

/** The hash the page would show for each issue: from the boot data, as the server sends it. */
export async function hashesOf(t: TestServer): Promise<Map<string, string>> {
  const plan = PlanPayload.parse(await (await t.fetch("/data/plan.json")).json());
  return new Map(plan.issues.map((i) => [`${i.plan}/${i.key}`, i.hash]));
}

/** A PUT body for a mark, as the page sends it. */
export const markBody = (status: string, comment: string, seen: string, base: number | null = null): RequestInit => json({ status, comment, seen, base });
