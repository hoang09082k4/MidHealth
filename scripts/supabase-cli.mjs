import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(projectRoot, 'node_modules', 'supabase', 'dist', 'supabase.js');

process.env.SUPABASE_TELEMETRY_DISABLED ||= '1';

const dockerCandidates = [
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DockerDesktop', 'resources', 'bin'),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Docker', 'Docker', 'resources', 'bin'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Docker', 'Docker', 'resources', 'bin'),
].filter(Boolean);
const dockerDirectory = dockerCandidates.find((directory) =>
  ['docker.exe', 'docker'].some((name) => existsSync(path.join(directory, name))));
if (dockerDirectory && !process.env.PATH.split(path.delimiter).includes(dockerDirectory)) {
  process.env.PATH = `${dockerDirectory}${path.delimiter}${process.env.PATH}`;
}

const dockerCheck = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
  cwd: projectRoot,
  encoding: 'utf8',
  timeout: 30000,
  windowsHide: true,
});
if (dockerCheck.error || dockerCheck.status !== 0) {
  console.error('Supabase local Studio needs Docker Engine. Install or start Docker Desktop, then run this command again.');
  process.exit(1);
}

const child = spawn(process.execPath, [cliPath, ...process.argv.slice(2)], {
  cwd: projectRoot,
  env: process.env,
  stdio: 'inherit',
});

child.on('error', (error) => {
  console.error(`Could not start Supabase CLI: ${error.message}`);
  process.exitCode = 1;
});

child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
