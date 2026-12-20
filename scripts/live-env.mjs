/**
 * Shared helpers for the live end-to-end scripts: locate an Opera GX / Chromium binary and read the
 * DeepSeek key without hard-coding anything personal.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Browser executable for the live scripts, in order of preference:
 *   1. CXE_OPERA (explicit path to opera.exe / chrome)
 *   2. newest Opera GX install under %LOCALAPPDATA%/Programs/Opera GX (Windows)
 *   3. `opera` resolved from PATH
 */
export function resolveOpera() {
  if (process.env.CXE_OPERA) return process.env.CXE_OPERA;

  const macApp = '/Applications/Opera GX.app/Contents/MacOS/Opera GX';
  if (existsSync(macApp)) return macApp;

  const installRoots = [
    path.join(os.homedir(), 'AppData/Local/Programs/Opera GX'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs/Opera GX') : null,
  ].filter(Boolean);

  for (const root of installRoots) {
    if (!existsSync(root)) continue;
    const versions = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(root, entry.name, 'opera.exe')))
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    if (versions.length) return path.join(root, versions[0], 'opera.exe');
  }

  return 'opera';
}

/**
 * DeepSeek API key for the live scripts: DEEPSEEK_API_KEY from the environment, else from a local
 * `.env` (project root first, then a couple of common Hermes locations). Never printed.
 */
export function readDeepseekKey() {
  if (process.env.DEEPSEEK_API_KEY?.trim()) return process.env.DEEPSEEK_API_KEY.trim();

  const envPaths = [
    path.resolve('.env'),
    path.join(os.homedir(), '.hermes', '.env'),
    path.join(os.homedir(), 'AppData/Local/hermes/.env'),
    process.env.HERMES_HOME ? path.join(process.env.HERMES_HOME, '.env') : null,
  ].filter(Boolean);

  for (const envPath of envPaths) {
    if (!existsSync(envPath)) continue;
    const match = readFileSync(envPath, 'utf8').match(/^\s*DEEPSEEK_API_KEY\s*=\s*(.+)\s*$/m);
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
  }

  throw new Error('DEEPSEEK_API_KEY not set and no .env with DEEPSEEK_API_KEY found — export DEEPSEEK_API_KEY or add it to .env');
}
