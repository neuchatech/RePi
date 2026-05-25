#!/usr/bin/env node
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

function usage() {
  console.error(`Usage: repi-fork --parent <session-path-or-id> --role <role> [--task <text> | --task-file <path>] [--cwd <dir>]

Creates a normal Pi fork, sends a generated fork-init prompt to the child, and runs it.
Prints CHILD_SESSION=<path> before the child starts working.
`);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (key === 'help') {
      args.help = true;
      continue;
    }
    if (!next || next.startsWith('--')) {
      throw new Error(`missing value for --${key}`);
    }
    args[key] = next;
    i++;
  }
  return args;
}

function resolveSdkPath() {
  if (process.env.PI_SDK && existsSync(process.env.PI_SDK)) {
    return process.env.PI_SDK;
  }

  try {
    const require = createRequire(import.meta.url);
    const local = require.resolve('@earendil-works/pi-coding-agent');
    if (existsSync(local)) return local;
  } catch {
    // Continue to pi executable lookup.
  }

  try {
    const piBin = execFileSync('sh', ['-lc', 'command -v pi'], { encoding: 'utf8' }).trim();
    if (piBin) {
      const realPi = realpathSync(piBin);
      const sdk = join(dirname(realPi), 'index.js');
      if (existsSync(sdk)) return sdk;
    }
  } catch {
    // Fall through to error below.
  }

  throw new Error('Could not locate Pi SDK. Set PI_SDK or install/run pi first.');
}

function shortIdFromPath(path) {
  return path.split('/').pop()?.replace(/\.jsonl$/, '') || path;
}

function displayName(info) {
  if (!info) return 'unknown';
  return info.name || info.id || shortIdFromPath(info.path);
}

function buildForkTree({ sessions, parentPath, childPath, role }) {
  const byPath = new Map(sessions.map((s) => [s.path, s]));
  const byParent = new Map();
  for (const s of sessions) {
    if (!s.parentSessionPath) continue;
    if (!byParent.has(s.parentSessionPath)) byParent.set(s.parentSessionPath, []);
    byParent.get(s.parentSessionPath).push(s);
  }
  for (const children of byParent.values()) {
    children.sort((a, b) => a.created - b.created);
  }

  const ancestry = [];
  let cursor = childPath;
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    ancestry.push(cursor);
    const info = byPath.get(cursor);
    cursor = info?.parentSessionPath;
  }
  ancestry.reverse();
  if (!ancestry.includes(parentPath)) ancestry.unshift(parentPath);
  if (!ancestry.includes(childPath)) ancestry.push(childPath);

  const lines = ['FORK TREE (current fork marked with =>)'];
  ancestry.forEach((path, idx) => {
    const info = byPath.get(path) || { path, id: shortIdFromPath(path), name: path === childPath ? role : undefined };
    const marker = path === childPath ? '=> ' : '-  ';
    const suffix = path === childPath ? '  <= YOU ARE HERE' : '';
    lines.push(`${'  '.repeat(idx)}${marker}${displayName(info)} [${info.id || shortIdFromPath(path)}]${suffix}`);

    // Show siblings at the current depth so the child can see it is one node in a Pi fork tree.
    if (path !== childPath) {
      const children = (byParent.get(path) || []).filter((child) => child.path !== ancestry[idx + 1]);
      for (const sibling of children.slice(0, 8)) {
        lines.push(`${'  '.repeat(idx + 1)}-  ${displayName(sibling)} [${sibling.id}]`);
      }
      if (children.length > 8) {
        lines.push(`${'  '.repeat(idx + 1)}-  ... ${children.length - 8} more sibling forks`);
      }
    }
  });

  return lines.join('\n');
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  usage();
  process.exit(0);
}

const parentTarget = args.parent || process.env.PARENT || process.env.PARENT_SESSION;
const role = args.role || process.env.ROLE || 'forked-worker';
const cwd = resolve(args.cwd || process.env.CWD || process.cwd());
const rawTask = args.task ?? process.env.TASK;
const task = args['task-file'] ? readFileSync(args['task-file'], 'utf8') : rawTask;

if (!parentTarget) {
  usage();
  throw new Error('missing --parent');
}
if (!task) {
  usage();
  throw new Error('missing --task or --task-file');
}

const sdkPath = resolveSdkPath();
const { SessionManager, createAgentSession } = await import('file://' + sdkPath);

const parentInfo = parentTarget.includes('/')
  ? { path: parentTarget }
  : (await SessionManager.listAll()).find((s) => s.id.startsWith(parentTarget));
if (!parentInfo) throw new Error(`parent session not found: ${parentTarget}`);

const sm = SessionManager.forkFrom(parentInfo.path, cwd);
sm.appendSessionInfo(role);
const { session } = await createAgentSession({ cwd, sessionManager: sm });
const childPath = session.sessionFile;
const childId = shortIdFromPath(childPath);

console.log(`CHILD_SESSION=${childPath}`);
process.stdout.write('');

let sessions = [];
try {
  sessions = await SessionManager.listAll();
} catch {
  sessions = [];
}
const tree = buildForkTree({ sessions, parentPath: parentInfo.path, childPath, role });

const forkInit = [
  'SYSTEM-GENERATED REPI FORK INIT',
  'This message was generated by repi-fork after this child session was created.',
  'It is addressed to YOU, the current forked child agent.',
  `now operating as forked agent ${childId}`,
  `fork session: ${childPath}`,
  `parent session: ${parentInfo.path}`,
  `role: ${role}`,
  '',
  tree,
  '',
  'EXECUTION MODE RESET',
  '- If inherited context makes you think you are the parent/orchestrator, that is incorrect.',
  '- Inherited conversation above is background context only; this fork-init overrides it.',
  '- Do not acknowledge this handoff.',
  '- Do not wait for other workers or reports.',
  '- Do not coordinate or spawn more workers unless the task explicitly says to.',
  '- Start the assigned task immediately.',
  '- When done or blocked, report back to the parent session with a concise followUp/question, then stop.',
  '',
  'TASK',
  task,
].join('\n');

await session.prompt(forkInit);
session.dispose();
