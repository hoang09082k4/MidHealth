import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const container = 'supabase_db_MidHealth';
const hostedRef = 'rjlllkjcnjipzcvdsqpr';
const website = 'http://midhealth.clinic';
const cli = path.join(root, 'node_modules', 'supabase', 'dist', 'supabase.js');
const directory = path.join(root, 'artifacts', 'integration-fixtures');
const files = path.join(root, 'supabase', 'fixtures');
const { positionals: [command = 'dry-run'], values } = parseArgs({
  allowPositionals: true,
  options: {
    batch: { type: 'string' },
    hosted: { type: 'boolean' },
    from: { type: 'string', default: '2026-11-01' },
    to: { type: 'string', default: '2027-01-31' },
    seed: { type: 'string', default: '61205' },
  },
});
values.batch ??= values.hosted ? 'integration-hosted-2026-11-to-2027-01' : 'integration-2026-11-to-2027-01';

function validateOptions() {
  if (!['dry-run', 'apply', 'verify', 'rollback', 'rollback-dry-run'].includes(command)) throw new Error('Unknown fixture command.');
  if (!/^integration-[a-z0-9-]{1,48}$/.test(values.batch)) throw new Error('Use a batch key beginning with integration-.');
  for (const date of [values.from, values.to]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Use valid ISO calendar dates.');
  }
  const days = (Date.parse(values.to) - Date.parse(values.from)) / 86400000 + 1;
  if (days < 1 || days > 93) throw new Error('Use an inclusive date range of 1–93 days.');
  if (!/^\d{1,9}$/.test(values.seed)) throw new Error('Use an integer seed of up to nine digits.');
}

function run(executable, args, { input, output } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
    });
    let stdout = '';
    let stderr = '';
    const copied = output
      ? pipeline(child.stdout, createWriteStream(output, { flags: 'wx', mode: 0o600 }))
      : Promise.resolve(child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; }));
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
    child.once('error', reject);
    child.once('close', code => {
      copied.then(() => code === 0 ? resolve(stdout.trim())
        : reject(new Error((stderr.trim() || stdout.trim()).slice(-6000) || `${path.basename(executable)} exited (${code}).`)), reject);
    });
    child.stdin.end(input);
  });
}

const docker = (args, options) => run('docker', args, options);

async function verifyTarget() {
  const endpoint = await docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (process.env.DOCKER_HOST || !/^(npipe:\/\/\/\/\.\/pipe\/docker(?:_engine|DesktopLinuxEngine)|unix:\/\/\/[^\s]+)$/.test(endpoint)) {
    throw new Error('A local Docker Engine context is required.');
  }
  if (values.hosted) {
    const linkedRef = (await fs.readFile(path.join(root, 'supabase', '.temp', 'project-ref'), 'utf8')).trim();
    const deploymentHost = await docker(['exec', 'midhealth-app', 'node', '-e',
      'console.log(new URL(process.env.SUPABASE_URL).hostname)']);
    if (linkedRef !== hostedRef || deploymentHost !== `${hostedRef}.supabase.co`) {
      throw new Error('The linked Supabase project must match the running MidHealth website.');
    }
    const response = await fetch(`${website}/api/health`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok || (await response.json()).status !== 'ok') throw new Error('The MidHealth website is not healthy.');
    return;
  }
  const identity = await docker(['inspect', '--format', '{{.Name}}|{{.State.Running}}|{{.Config.Image}}|{{index .Config.Labels "com.supabase.cli.project"}}', container]);
  if (!/^\/supabase_db_MidHealth\|true\|(?:public\.ecr\.aws\/)?supabase\/postgres:[^|]+\|MidHealth$/.test(identity)) {
    throw new Error('Expected the running Supabase CLI database container for the local MidHealth project.');
  }
}

async function query(input) {
  const variables = {
    batch_key: values.batch, from_date: values.from, to_date: values.to, seed_value: values.seed,
    fixture_environment: values.hosted ? 'demo' : 'local',
  };
  if (!values.hosted) {
    const output = await docker(['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
      ...Object.entries(variables).flatMap(([key, value]) => ['-v', `${key}=${value}`]),
      '-U', 'postgres', '-d', 'postgres'], { input });
    return JSON.parse(output.split(/\r?\n/).at(-1));
  }
  const filename = path.join(directory, `hosted-${randomUUID()}.sql`);
  // SQL literal inputs are restricted to validated date, seed and batch key formats.
  await fs.writeFile(filename, input.replace(/:'([a-z_]+)'/g, (_, key) => {
    if (!Object.hasOwn(variables, key)) throw new Error(`Unknown SQL variable ${key}`);
    return `'${variables[key]}'`;
  }), { flag: 'wx', mode: 0o600 });
  try {
    const output = await run(process.execPath, [cli, 'db', 'query', '--linked', '--file', filename, '--agent=yes', '--output', 'json']);
    const result = JSON.parse(output.slice(output.indexOf('{'))).rows?.at(-1)?.jsonb_build_object;
    if (!result?.outcome) throw new Error('The hosted command did not return a fixture verification result.');
    return result;
  } finally {
    await fs.unlink(filename);
  }
}

async function main() {
  validateOptions();
  await verifyTarget();
  const sql = name => fs.readFile(path.join(files, `${name}.sql`), 'utf8');
  const setup = await sql('integration-context');
  const report = await sql('integration-verify');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backup;
  await fs.mkdir(directory, { recursive: true });
  if (command === 'apply' || command === 'rollback') {
    if (values.hosted) {
      backup = JSON.parse(await run(process.execPath, ['backend/scripts/backup_connected_database.js'])).output;
    } else {
      backup = path.join(directory, `${values.batch}-${command}-${stamp}.dump`);
      await docker(['exec', container, 'pg_dump', '-U', 'postgres', '-d', 'postgres', '-Fc'], { output: backup });
    }
    if (!backup || (await fs.stat(backup)).size < 1000) throw new Error('The database backup is incomplete.');
    console.log(`Backup ${path.relative(root, backup)}`);
  }
  const deleting = command.startsWith('rollback');
  const seeding = command === 'apply' || command === 'dry-run';
  const body = deleting ? await sql('integration-rollback')
    : seeding ? [await sql('integration-seed'), await sql('integration-coordination')].join('\n') : '';
  const ending = command === 'apply' || command === 'rollback' ? 'commit;' : 'rollback;';
  const result = await query([setup, body, report, ending].join('\n'));
  const reportPath = path.join(directory, `${values.batch}-${command}-${stamp}.json`);
  const target = values.hosted ? `MidHealthDB (${hostedRef}) at ${website}` : 'Supabase local MidHealth';
  await fs.writeFile(reportPath, JSON.stringify({ command, target, backup: backup && path.relative(root, backup), ...result }, null, 2) + '\n');
  console.log(JSON.stringify({
    command, batch: values.batch, outcome: result.outcome, appointments: result.fixture?.appointments,
    slots: result.fixture?.appointment_slots, checks: result.checks, report: path.relative(root, reportPath),
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
