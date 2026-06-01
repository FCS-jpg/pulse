#!/usr/bin/env node
import readline from 'node:readline';
import process from 'node:process';
import { render } from 'ink';
import React from 'react';
import { loadConfig, saveConfig, incrementSessionCount, loadProjectMemory, parseFastFlag } from './config.js';
import { App } from './tui/App.js';

// ── Terminal width guard ─────────────────────────────────────────────────────
const MIN_COLS = 60;
if (process.stdout.columns && process.stdout.columns < MIN_COLS) {
  console.error(`Pulse: terminal too narrow (${process.stdout.columns} cols, min ${MIN_COLS}). Resize and try again.`);
  process.exit(1);
}

const args = process.argv.slice(2);
const fast = parseFastFlag(args);
const nonFlagArgs = args.filter(a => !a.startsWith('--') && !a.startsWith('-'));
const initialTask = nonFlagArgs.length > 0 ? nonFlagArgs.join(' ') : undefined;

// ── Onboarding helpers (pre-Ink readline) ────────────────────────────────────

async function promptForApiKey(rl: readline.Interface): Promise<string> {
  return new Promise((resolve) => {
    console.log('');
    console.log('  P U L S E');
    console.log('  The free AI coding agent. No API costs, ever.');
    console.log('');
    console.log('  To get started, you need a free Groq API key.');
    console.log('  Get one at: console.groq.com  (free, takes 30 seconds)');
    console.log('');
    rl.question('  Enter your key: ', (answer) => resolve(answer.trim()));
  });
}

async function validateKey(apiKey: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  // Load or create config
  let config;
  try {
    config = loadConfig();
  } catch {
    // First run — use readline before Ink starts
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let apiKey = '';

    while (!apiKey) {
      apiKey = await promptForApiKey(rl);
      if (!apiKey) { console.log('  Key cannot be empty.'); continue; }
      process.stdout.write('  Validating key... ');
      const valid = await validateKey(apiKey);
      if (valid || apiKey.startsWith('gsk_')) {
        console.log('✓\n');
        config = { api_key: apiKey, sessionsCount: 0 };
        saveConfig(config);
      } else {
        console.log('✗ Invalid key. Try again.');
        apiKey = '';
      }
    }

    rl.close();
    if (!config) process.exit(1);
  }

  // Track session count for key hints auto-hide
  config = incrementSessionCount(config);
  const showHints = (config.sessionsCount ?? 1) <= 3;

  const projectMemory = loadProjectMemory();

  // Launch Ink TUI — takes over stdin/stdout from here
  const { waitUntilExit } = render(
    React.createElement(App, {
      apiKey: config.api_key,
      projectMemory,
      fast,
      showHints,
      initialTask,
    }),
    { exitOnCtrlC: true }
  );

  await waitUntilExit();
}

main().catch((err) => {
  console.error('\nPulse error:', (err as Error).message);
  process.exit(1);
});
