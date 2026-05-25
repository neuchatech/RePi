---
name: repi
description: Orchestrate Pi chats directly with short one-off Pi SDK shell snippets; list, read, create, fork, resume, and message normal Pi sessions without adding a manager, daemon, CLI, broker, dashboard, or persistent runtime.
---

# RePi

Use RePi when you need lightweight orchestration across normal Pi chats. This
is not a runtime: run small ad-hoc SDK snippets from the shell when useful.

Pi's durable global chat store is `~/.pi/agent/sessions/`. Keep using normal Pi
session files so VS Code Pi can show the same chats, tree, and history.

Use `SessionManager` to list/open/create/fork/resume sessions and
`AgentSession` through `createAgentSession()` to run or send prompts.

## Delegation Model

Default to **forking** when delegating work. A fork keeps the parent's current
context, decisions, and understanding, then refocuses the child on one bounded
task. Use a fresh `create()` session only when you intentionally want a clean
brain: independent hypotheses, bias reduction, clean-room review, or tests that
should not inherit the parent state.

Because a fork inherits the parent's conversation, every forked child must get a
script-generated handoff header before the task. The header must include the
new child session id/path and say it is now operating as a forked child agent.
Generate this header in the SDK snippet from `session.sessionFile`; do not rely
only on manually written prose.

## Rules

- Prefer one-off `node -e` snippets over new files.
- Do not build a manager, daemon, CLI, broker, dashboard, extension tool, or
  persistent process.
- Fork by default for delegation; create only for intentionally fresh workers.
- Give workers bounded tasks and ask for concise final results.
- Tell workers to report blockers or questions back to the parent session.
- Avoid prompting the same session from two processes at once.
- Treat session paths and ids as the routing handles. Resolve ids with
  `SessionManager.listAll()`.
- Before acting on a repeated completion label, inspect the session history and
  do not spawn duplicate follow-up workers if the label was already handled.

## SDK Setup

Run this once in the shell before the snippets if the SDK is not installed in
the current project:

```bash
export PI_SDK="$(npx -y -p @earendil-works/pi-coding-agent -c 'dirname "$(dirname "$(command -v pi)")"')/@earendil-works/pi-coding-agent/dist/index.js"
```

Then snippets can import the SDK with:

```js
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
```

If the package is locally installed, plain imports also work:

```bash
node --input-type=module -e 'import { SessionManager } from "@earendil-works/pi-coding-agent"; console.log(await SessionManager.listAll())'
```

## List Sessions

```bash
node --input-type=module -e '
const { SessionManager } = await import("file://" + process.env.PI_SDK);
const rows = (await SessionManager.listAll()).slice(0, 30).map(s => ({
  id: s.id,
  name: s.name ?? "",
  cwd: s.cwd,
  messages: s.messageCount,
  modified: s.modified.toISOString(),
  path: s.path
}));
console.table(rows);
'
```

## Read Or Summarize

```bash
export SESSION="paste-session-path-or-id"
node --input-type=module -e '
const target = process.env.SESSION;
const { SessionManager } = await import("file://" + process.env.PI_SDK);
const info = target.includes("/") ? { path: target } : (await SessionManager.listAll()).find(s => s.id.startsWith(target));
if (!info) throw new Error("session not found: " + target);
const sm = SessionManager.open(info.path);
const text = sm.buildSessionContext().messages.map(m => {
  const parts = Array.isArray(m.content) ? m.content.map(p => p.text ?? "").join("") : (m.content ?? "");
  return `${m.role}: ${parts}`;
}).join("\n\n");
console.log(text.slice(-12000));
'
```

## Fork A Worker From A Parent (Default)

Use this for normal delegation. The snippet forks the parent, derives the new
child id from `session.sessionFile`, and prepends a generated handoff so the
child understands it is the forked worker, not the parent continuing.

```bash
export PARENT="paste-parent-session-path-or-id"
export ROLE="billing-flow-worker"
export TASK="Check the billing flow. Return concise findings."
node --input-type=module -e '
const target = process.env.PARENT;
const role = process.env.ROLE || "forked-worker";
const task = process.env.TASK || "Do the assigned worker task.";
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const parent = target.includes("/") ? { path: target } : (await SessionManager.listAll()).find(s => s.id.startsWith(target));
if (!parent) throw new Error("parent session not found: " + target);
const sm = SessionManager.forkFrom(parent.path, process.cwd());
sm.appendSessionInfo(role);
const { session } = await createAgentSession({ cwd: process.cwd(), sessionManager: sm });
const childPath = session.sessionFile;
const childId = childPath.split("/").pop()?.replace(/\.jsonl$/, "") || childPath;
const handoff = [
  "SYSTEM-GENERATED REPI FORK HANDOFF",
  `now operating as forked agent ${childId}`,
  `fork session: ${childPath}`,
  `parent session: ${parent.path}`,
  `role: ${role}`,
  "Inherited conversation above is background context only.",
  "You are the forked child worker, not the parent/orchestrator.",
  "Do not continue the parent orchestration or spawn more workers unless the task explicitly says to.",
  "When done or blocked, report back to the parent session with a concise done/question message, then stop."
].join("\n");
await session.prompt(`${handoff}\n\nTASK:\n${task}`);
console.log(childPath);
session.dispose();
'
```

## Create A Fresh Worker Session (Exception)

Use `create()` only when you want a worker that does not inherit the parent's
current context or bias.

```bash
export TASK="Inspect the auth module with a clean-room perspective. Return only: findings, files read, risks."
node --input-type=module -e '
const task = process.env.TASK;
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const sm = SessionManager.create(process.cwd());
sm.appendSessionInfo("fresh-worker");
const { session } = await createAgentSession({ cwd: process.cwd(), sessionManager: sm });
await session.prompt(`${task}\n\nThis is a fresh RePi worker session, not a fork. When done, report a concise final result. If blocked, ask the parent session a specific question.`);
console.log(session.sessionFile);
session.dispose();
'
```

## Message Or Resume A Session

```bash
export SESSION="paste-session-path-or-id"
export MSG="Worker result: auth flow is sound; main risk is missing token expiry test."
node --input-type=module -e '
const target = process.env.SESSION;
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const info = target.includes("/") ? { path: target } : (await SessionManager.listAll()).find(s => s.id.startsWith(target));
if (!info) throw new Error("session not found: " + target);
const sm = SessionManager.open(info.path);
const { session } = await createAgentSession({ cwd: sm.getCwd(), sessionManager: sm });
await session.prompt(process.env.MSG);
console.log(session.sessionFile);
session.dispose();
'
```

## Worker Prompt Shape

For forked workers, prepend the script-generated handoff from the fork snippet,
then use this task shape:

```text
TASK:
Role: <worker role>
Scope: <files/dirs allowed>
Task: <bounded task>
Deliverable: concise final result with files changed/read and remaining risks.
Coordination: if blocked, message the parent session with one specific question.
Parent session: <path or id>
Report label: <stable label, if the parent is waiting for one>
Stop after reporting; do not keep working in parallel with the parent.
```

When a child has a question or is done, it should use the "Message Or Resume A
Session" snippet targeting the parent session. The parent can then inspect the
new message, answer, and message the worker session back.
