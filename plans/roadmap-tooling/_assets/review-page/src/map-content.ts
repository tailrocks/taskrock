import type { IconName } from "./icons";

// Words for the map (#/map). Each line paraphrases vitalik/plan.md or the plans in redesign/plans.
// Counts never live here: the map derives them from the data.

/**
 * The one wave table: a wave's name, one-line goal, icon and plain-words "what you get" live here only.
 * Its colour is `--w<n>` in app.css, picked by `hueOf`. Every page reads names from here, never from the plan files.
 * "What it needs" and "what it needs from you" are counted from the data, not written.
 */
export interface WaveText {
  readonly label: string;
  readonly goal: string;
  readonly icon: IconName;
  readonly gets: string;
}

export const WAVE_TEXT: Readonly<Record<string, WaveText>> = {
  W0: { label: "Your decisions", goal: "Answers and accounts only you can give, so Atlas starts on day one.", icon: "person", gets: "Nothing you can see yet. These answers and accounts let W1 start on day one." },
  W1: { label: "Atlas on 3 chains", goal: "Trace money across Ethereum, Tron and Bitcoin on real data.", icon: "graph", gets: "An investigator traces funds across Ethereum, Tron and Bitcoin in Atlas on real data. It ships in three releases: read-only first, then sign-in with saved graphs and USD, then the rest." },
  W2: { label: "Panoptes AI", goal: "Ask an AI agent about an address or hop and get cited answers.", icon: "sparkle", gets: "A signed-in user asks Panoptes about an address, a transaction or an Atlas node and gets answers from a real AI model, with the tool reads behind them, kept as history." },
  W3: { label: "Investigations", goal: "Open a case, pin frozen evidence and export it, all audited.", icon: "folder", gets: "An investigator opens a case, pins evidence from Atlas, Explorer and Panoptes as frozen facts, and exports the case. Every action is recorded in an audit trail." },
  W4: { label: "Forge", goal: "Queries, dashboards and exports over the analytics copy.", icon: "chart", gets: "Forge runs on real data from the analytics copy, with a library, dashboards and exports. Atlas reads for busy wallets get faster." },
  W5: { label: "Kubernetes", goal: "Move the services to the production cluster. No new feature.", icon: "server", gets: "No new feature. The services, the gateway and CI move to the Kubernetes cluster, only after W1 to W3 are final." },
  W6: { label: "Later", goal: "Breadth and polish that no priority needs yet.", icon: "clock", gets: "Work that can wait or may never be built: breadth and polish that no current priority needs, such as the MCP launch and performance polish." },
};

/** Waves beyond W6, or a plan in steps, reuse the seven hues in turn. */
export const HUES = 7;
export const hueOf = (n: number): number => ((n % HUES) + HUES) % HUES;

/** The glossary. Plain words for every term the map uses, in the order a newcomer meets them. */
export const GLOSSARY: readonly { readonly term: string; readonly plain: string }[] = [
  { term: "Wave", plain: "One stage of the roadmap, W0 to W6, in priority order. Start at W0." },
  { term: "Release", plain: "A part of W1 that can ship on its own: W1a, then W1b, then W1c." },
  { term: "Task group", plain: "Tasks that belong together. GitHub calls it an epic." },
  { term: "Task", plain: "One piece of work, for one builder or for you." },
  { term: "Area", plain: "The product or part of the system a task group is in, such as Atlas or Audit." },
  { term: "Yours", plain: "A task only you can do: a decision, an account, a sign-off." },
  { term: "Needs", plain: "Work that must finish before this can start." },
  { term: "Unlocks", plain: "Work that can start once this is done." },
  { term: "Step", plain: "A row of tasks that can start together once the row above is done." },
  { term: "Longest path", plain: "The longest chain of needs. It sets the least time the work can take." },
  { term: "Out of date", plain: "You reviewed it, then its text changed. Look again and confirm." },
  { term: "ID", plain: "The plan's own code for a task, such as 01 A2.6. Shown in the card and on hover." },
];

export const RELEASE_TEXT: Readonly<Record<string, { readonly label: string; readonly goal: string }>> = {
  W1a: { label: "Read-only Atlas", goal: "All three chains, read-only, with drafts kept in the browser." },
  W1b: { label: "Signed-in Atlas", goal: "Sign-in, saved graphs, sharing and USD values." },
  W1c: { label: "Completeness", goal: "Internal transfers, node safety, the rest of identity and renames." },
};

/** Short names for products (plans), for lane labels. */
export const PLAN_SHORT: Readonly<Record<string, { readonly name: string; readonly icon: IconName }>> = {
  "00-workspace-foundation": { name: "Identity", icon: "lock" },
  "01-atlas": { name: "Atlas", icon: "graph" },
  "02-investigations": { name: "Investigations", icon: "folder" },
  "03-forge": { name: "Forge", icon: "chart" },
  "04-panoptes": { name: "Panoptes chats", icon: "chat" },
  "05-performance": { name: "Performance", icon: "gauge" },
  "05-trailrock": { name: "trailrock", icon: "box" },
  "06-ai-agent": { name: "AI agent", icon: "sparkle" },
  "07-naming": { name: "Naming", icon: "tag" },
  "07-ruxel": { name: "ruxel", icon: "box" },
  "07-velnor-new": { name: "velnor", icon: "box" },
  "08-api-standards": { name: "API standards", icon: "braces" },
  "09-chain-data": { name: "Chain data", icon: "cube" },
  "09-schemalane": { name: "Schemalane", icon: "box" },
  "09-weavelane": { name: "weavelane", icon: "box" },
  "10-audit": { name: "Audit", icon: "shield" },
  "10-trailrock": { name: "trailrock", icon: "box" },
  "11-mcp": { name: "MCP server", icon: "plug" },
  "12-explorer": { name: "Explorer", icon: "search" },
};

/** 2 to 5 word labels for epics whose written title is longer. Others use the title from proposal.json. */
export const EPIC_LABEL: Readonly<Record<string, string>> = {
  "09-chain-data/C0": "Decisions and licences",
  "09-chain-data/C8": "Query engine repository",
  "10-audit/T0": "Decisions and counsel",
  "01-atlas/A1": "Ethereum and Tron reads",
  "01-atlas/A7": "Swaps and bridges",
  "07-naming/N0": "Naming standard",
  "07-naming/N2": "Deploys use new names",
  "07-naming/N3": "Records and close-out",
  "08-api-standards/A2": "Chain APIs to standard",
  "08-api-standards/A4": "Web app follows schema",
  "10-trailrock/T0": "Populate trailrock",
  "07-naming/N4": "Kubernetes production target",
  "11-mcp/M0": "Decisions and amendments",
  "03-forge/FG8": "Analytics copy and engine",
  "07-ruxel/N4": "ruxel cluster recipes",
  "11-mcp/M4": "MCP server skeleton",
  "11-mcp/M6": "MCP launch",
};

/** 2 to 5 word labels for the W0 decisions; their notes in proposal.json say the rest. */
export const OWNER_LABEL: Readonly<Record<string, string>> = {
  "00-workspace-foundation/F0-5": "Google sign-in for staff",
  "00-workspace-foundation/F0-6": "Email relay for sign-in",
  "00-workspace-foundation/F0-7": "Confirm SPEC-012 changes",
  "05-performance/D0-12": "Name edge host access",
  "09-chain-data/C0-5": "Rotate leaked keys",
  "09-chain-data/C0-7": "Record free disk space",
  "09-chain-data/C0-13": "Retire the old AWS key",
  "09-chain-data/C0-14": "Server encryption choice",
  "09-chain-data/C6-1": "Rotate QuickNode tokens",
  "09-chain-data/C6-5": "Archive bucket for backups",
  "09-chain-data/C6-31": "Approve the SMART tools",
  "09-chain-data/C8-15": "Token for private repos",
  "10-audit/T0-2": "Approve SPEC-010 changes",
  "10-audit/T0-3": "Counsel on async audit",
  "10-audit/T0-7": "Set WAL limit and paging",
  "12-explorer/X0-2": "Find the price table feed",
};
