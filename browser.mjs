// Shared browser bootstrap for the overnight pre-fill. Launches a DETACHED system Chrome with a dedicated
// profile + CDP port ONCE; subsequent runs connect to the same instance. Because Chrome is spawned detached
// (unref'd) and we never call browser.close(), the window and all filled tabs SURVIVE after the node script
// exits — that is what lets the candidate wake up to pre-filled tabs.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9222;
const USER_DATA_DIR = '/Users/YOUR_USERNAME/career-ops/.chrome-prefill';
const CDP = `http://127.0.0.1:${PORT}`;

async function tryConnect() {
  try { return await chromium.connectOverCDP(CDP, { timeout: 2000 }); } catch { return null; }
}

// Ensure the detached Chrome is running and return a connected Browser. Never closes Chrome.
export async function getBrowser() {
  let b = await tryConnect();
  if (b) return b;
  if (!existsSync(USER_DATA_DIR)) mkdirSync(USER_DATA_DIR, { recursive: true });
  const child = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=Translate',
    'about:blank',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 500)); b = await tryConnect(); if (b) return b; }
  throw new Error('could not connect to detached Chrome on ' + CDP);
}

// Get the persistent context (Chrome launched with a profile exposes one default context).
export async function getContext() {
  const b = await getBrowser();
  const ctx = b.contexts()[0] || (await b.newContext());
  return { browser: b, context: ctx };
}
