# Pulse

**The free AI coding agent. No API costs, ever.**

Pulse is a terminal coding agent that runs entirely on free AI models via [Groq](https://console.groq.com). It reads your code, writes files, runs shell commands, and searches your codebase — without spending a dollar.

```
  P U L S E  qwen/qwen3-32b          200 left today
 ─────────────────────────────────────────────────────
  You
  add error handling to the fetch calls in openrouter.ts

  Pulse
  ▶ read_file src/providers/openrouter.ts  ✓
  ▶ write_file src/providers/openrouter.ts ✓

  Done. Added try/catch for TypeError (network down),
  5xx retry with 3s delay, and 429 model rotation.

 > ▌
```

## Install

```bash
npm install -g pulse-agent
pulse
```

Or run without installing:

```bash
npx pulse-agent
```

Requires Node 18+. On first run, Pulse will ask for a free [Groq API key](https://console.groq.com).

## What it can do

- **Read and write files** — edits your code, shows a preview before writing
- **Run shell commands** — `npm install`, `tsc`, `pytest`, live output as it runs
- **Search your codebase** — ripgrep-powered, zero API cost
- **Remember your project** — add a `.pulse.md` file and Pulse loads it as context every session

## Models

Pulse uses free models on Groq — no credit card, no billing:

| Model | Used for |
|---|---|
| `qwen/qwen3-32b` | Default — best coding quality |
| `llama-3.3-70b-versatile` | Fallback when primary is rate-limited |
| `llama-3.1-8b-instant` | `--fast` mode for quick edits |

## Usage

```bash
pulse                          # interactive session
pulse "fix the TypeScript errors in src/"   # one-shot task
pulse --fast "rename variable x to index"  # lightweight mode
```

**Key bindings:**
- `↑↓` scroll chat history
- `Ctrl+K` clear session
- `Ctrl+C` exit
- `?` toggle key hints

## Project context

Create a `.pulse.md` in your project root and Pulse loads it automatically:

```markdown
# My Project
React 18 + TypeScript. Tests use Vitest. Styles use Tailwind.
Always use named exports. Never use `any`.
```

## Rate limits

Groq free tier gives ~14,400 requests/day across 3 models. Pulse rotates models automatically when one hits its limit.

## License

MIT
