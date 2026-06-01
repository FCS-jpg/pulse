import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface PulseConfig {
  api_key: string;
  sessionsCount?: number;
}

const CONFIG_DIR = path.join(os.homedir(), '.pulse');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
const DOT_PULSE_MAX_CHARS = 8000;

export function loadConfig(): PulseConfig {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error('NO_CONFIG');
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  const parsed = JSON.parse(raw) as Partial<PulseConfig>;
  if (!parsed.api_key) throw new Error('NO_API_KEY');
  return parsed as PulseConfig;
}

export function saveConfig(config: PulseConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), { mode: 0o600 });
}

export function incrementSessionCount(config: PulseConfig): PulseConfig {
  const updated = { ...config, sessionsCount: (config.sessionsCount ?? 0) + 1 };
  saveConfig(updated);
  return updated;
}

// Load .pulse.md from current working directory — returns content or null
export function loadProjectMemory(cwd = process.cwd()): string | null {
  const filePath = path.join(cwd, '.pulse.md');
  if (!fs.existsSync(filePath)) return null;

  let content = fs.readFileSync(filePath, 'utf8');
  if (content.length > DOT_PULSE_MAX_CHARS) {
    content = content.slice(0, DOT_PULSE_MAX_CHARS);
    return content + '\n[.pulse.md truncated at 8000 chars]';
  }
  return content;
}

export function parseFastFlag(args: string[]): boolean {
  return args.includes('--fast') || args.includes('-f');
}
