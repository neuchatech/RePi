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

## Rules

- Prefer one-off `node -e` snippets over new files.
- Do not build a manager, daemon, CLI, broker, dashboard, extension tool, or
  persistent process.
- Give workers bounded tasks and ask for concise final results.
- Tell workers to report blockers or questions back to the parent session.
- Avoid prompting the same session from two processes at once.
- Treat session paths and ids as the routing handles. Resolve ids with
  `SessionManager.listAll()`.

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

## Create A Worker Session

```bash
export TASK="Inspect the auth module. Return only: findings, files read, risks."
node --input-type=module -e '
const task = process.env.TASK;
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const sm = SessionManager.create(process.cwd());
sm.appendSessionInfo("worker");
const { session } = await createAgentSession({ cwd: process.cwd(), sessionManager: sm });
await session.prompt(`${task}\n\nWhen done, report a concise final result. If blocked, ask the parent session a specific question.`);
console.log(session.sessionFile);
session.dispose();
'
```

## Fork A Worker From A Parent

```bash
export PARENT="paste-parent-session-path-or-id"
export TASK="Continue from this context and check the billing flow. Return concise findings."
node --input-type=module -e '
const target = process.env.PARENT;
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const parent = target.includes("/") ? { path: target } : (await SessionManager.listAll()).find(s => s.id.startsWith(target));
if (!parent) throw new Error("parent session not found: " + target);
const sm = SessionManager.forkFrom(parent.path, process.cwd());
sm.appendSessionInfo("worker");
const { session } = await createAgentSession({ cwd: process.cwd(), sessionManager: sm });
await session.prompt(`${process.env.TASK}\n\nParent session: ${parent.path}\nReport back there with a concise done/question message.`);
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

Use this pattern when spawning a child session:

```text
Task: <bounded task>
Scope: <files/dirs allowed>
Deliverable: concise final result with files changed/read and remaining risks.
Coordination: if blocked, message the parent session with one specific question.
Parent session: <path or id>
```

When a child has a question or is done, it should use the "Message Or Resume A
Session" snippet targeting the parent session. The parent can then inspect the
new message, answer, and message the worker session back.
