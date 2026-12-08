// One contender for a store lock, run by test/lock-race.test.ts: `bun lock-child.ts <store file> <events file>`.
// It tries to take the store, holds it for a moment, and records what happened as one line per event.
import { appendFileSync } from "node:fs";
import { FileStore, StoreLocked } from "../../server/store";

const [store, events] = process.argv.slice(2);
if (!store || !events) throw new Error("usage: lock-child <store> <events>");
const st = new FileStore(store, () => undefined);
try {
  await st.lock();
  appendFileSync(events, `acquire ${process.pid} ${performance.timeOrigin + performance.now()}\n`);
  await Bun.sleep(200);
  appendFileSync(events, `release ${process.pid} ${performance.timeOrigin + performance.now()}\n`);
  await st.unlock();
} catch (e) {
  appendFileSync(events, `${e instanceof StoreLocked ? "refused" : "error"} ${process.pid} ${e instanceof Error ? e.message : String(e)}\n`);
}
