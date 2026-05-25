---
name: repi
description: Orchestrate Pi chats with short one-off Pi SDK shell snippets; list, read, fork, create, resume, and message sessions while staying close to Pi's native session model.
---

# RePi

Use RePi when you need lightweight orchestration across Pi chats. Run
small ad-hoc SDK snippets from the shell when useful, while staying close to
Pi's native session and fork model.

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
script-generated fork-init before the task. The fork-init must include the new
child session id/path, say it is now operating as a forked child agent, and show
the fork tree with the current child marked. Prefer the `repi-fork` helper so
this identity reset is generated inside the child session instead of being
hand-written in the parent's turn.

## Rules

- Prefer one-off `node -e` snippets over new files for routine orchestration.
- Do not introduce extra infrastructure unless the user asks for it or the task
  clearly requires it.
- Fork by default for delegation; create only for intentionally fresh workers.
- Give workers bounded tasks and ask for concise final results.
- Tell workers to report blockers or questions back to the parent session.
- Treat session paths and ids as the routing handles. Resolve ids with
  `SessionManager.listAll()`.
- Before acting on a repeated completion label, inspect the session history and
  do not spawn duplicate follow-up workers if the label was already handled.

## SDK Setup

Run this once in the shell before the snippets. Resolve an existing SDK first:
current project install, then the installed `pi` executable. Do not run `npx` as
part of routine setup; if this fails, ask the user before installing anything.

```bash
export PI_SDK="${PI_SDK:-$(node -e 'try { console.log(require.resolve("@earendil-works/pi-coding-agent")) } catch {}' 2>/dev/null)}"
if [ -z "$PI_SDK" ] || [ ! -f "$PI_SDK" ]; then
  if command -v pi >/dev/null 2>&1; then
    export PI_SDK="$(node -e 'const fs=require("fs"), path=require("path"); const p=fs.realpathSync(process.argv[1]); console.log(path.join(path.dirname(p), "index.js"))' "$(command -v pi)")"
  fi
fi
test -f "$PI_SDK" || { echo "Could not locate Pi SDK. Ask before installing @earendil-works/pi-coding-agent." >&2; exit 1; }
```

If the SDK cannot be found and the user agrees to install it, prefer a normal
install over repeated `npx` bootstrap. In a Node project, use the user's package
manager, for example:

```bash
npm install --save-dev @earendil-works/pi-coding-agent
```

Then rerun the SDK setup snippet.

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

Use `repi-fork` for normal delegation. It forks the parent, creates a generated
fork-init message inside the child session, prints the child session path, and
shows a fork tree with the current child clearly marked. This keeps the parent
from hand-writing the fork identity prompt in its own turn.

Run it in the background when the parent should launch workers and then stop:

```bash
export PARENT="paste-parent-session-path-or-id"
export ROLE="billing-flow-worker"
export TASK="Check the billing flow. Return concise findings."
nohup node RePi/scripts/repi-fork.mjs \
  --parent "$PARENT" \
  --role "$ROLE" \
  --task "$TASK" \
  > "repi-${ROLE}.log" 2>&1 &
```

For larger tasks, put the task in a temporary file and pass `--task-file` so the
launch command stays short:

```bash
cat > /tmp/repi-task.txt <<'EOF'
Role: billing-flow-worker
Scope: src/billing
Task: check the billing flow.
Deliverable: concise findings with files read and risks.
Coordination: report back to the parent session with a followUp done/question, then stop.
EOF
nohup node RePi/scripts/repi-fork.mjs --parent "$PARENT" --role "$ROLE" --task-file /tmp/repi-task.txt \
  > "repi-${ROLE}.log" 2>&1 &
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

Think of normal messages as queued Slack messages and steering messages as
calls/interruptions.

- Use `followUp` for routine progress, done reports, FYIs, and non-urgent
  coordination. This lets the receiving agent finish its current flow first.
- Use `steer` when the receiving agent is likely waiting for the answer, or
  when you intentionally need to refocus/intervene: answering a child question,
  correcting a bad assumption, stopping duplicate work, or aligning two workers
  that are drifting in incompatible directions.
- Multiple `followUp` messages to the same session are expected and should be
  treated as queued work, like Slack messages. Use them freely for routine
  reports even if the recipient may still be working; the recipient should
  handle them one by one when it reaches them.
- Be more careful with `steer`: it is an interruption. Use it deliberately when
  the recipient needs the information now, such as answering a question or
  correcting/refocusing active work.

```bash
export SESSION="paste-session-path-or-id"
export DELIVER_AS="followUp" # followUp for queued message, steer for interruption
export MSG="Worker result: auth flow is sound; main risk is missing token expiry test."
node --input-type=module -e '
const target = process.env.SESSION;
const deliverAs = process.env.DELIVER_AS === "steer" ? "steer" : "followUp";
const { SessionManager, createAgentSession } = await import("file://" + process.env.PI_SDK);
const info = target.includes("/") ? { path: target } : (await SessionManager.listAll()).find(s => s.id.startsWith(target));
if (!info) throw new Error("session not found: " + target);
const sm = SessionManager.open(info.path);
const { session } = await createAgentSession({ cwd: sm.getCwd(), sessionManager: sm });
await session.sendUserMessage(process.env.MSG, { deliverAs });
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
Session" snippet targeting the parent session, usually with `DELIVER_AS=followUp`.
When a parent answers a child question or intentionally refocuses a worker, use
`DELIVER_AS=steer` so the response is treated as an interruption.
