import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args, message) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  if (result.error || result.status !== 0) throw new Error(message);
}

try {
  const emulator = spawnSync('docker', ['inspect', 'midhealth-demo-auth'], { cwd: root, windowsHide: true, stdio: 'ignore' });
  if (emulator.status === 0) {
    const running = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', 'midhealth-demo-auth'], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (running.stdout.trim() === 'true') run('docker', ['stop', 'midhealth-demo-auth'], 'Could not stop the local Auth Emulator.');
  }
  const supabase = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (supabase.status === 0) {
    const local = JSON.parse(supabase.stdout);
    const api = new URL(local.API_URL || '');
    if (['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname) && api.port === '54321') {
      run(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'stop', '--yes'], 'Could not stop the local Supabase project.');
    }
  }
  console.log('Stopped local MidHealth demo services. Synthetic database and Auth Emulator data were retained.');
} catch (error) {
  console.error(`Local demo stop failed: ${error.message}`);
  process.exitCode = 1;
}
