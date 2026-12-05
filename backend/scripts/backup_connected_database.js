import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { supabase } from '../src/supabase.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const projectRef = new URL(config.supabaseUrl).hostname.split('.')[0];
if (projectRef !== 'rjlllkjcnjipzcvdsqpr') throw new Error('Unexpected Supabase project');
const response = await fetch(`${config.supabaseUrl}/rest/v1/`, {
  headers: { apikey: config.supabaseServiceRoleKey,
    Authorization: `Bearer ${config.supabaseServiceRoleKey}`, Accept: 'application/openapi+json' },
});
if (!response.ok) throw new Error(`OpenAPI request failed: ${response.status}`);
const openapi = await response.json();
const tables = Object.keys(openapi.paths).filter(name => name !== '/' && name.startsWith('/') && !name.startsWith('/rpc/') && !name.startsWith('/v_'))
  .map(name => name.slice(1)).sort();
const backup = { projectRef, createdAt: new Date().toISOString(), tables: {} };
for (const table of tables) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabase.from(table).select('*').range(start, start + 499);
    if (error) throw new Error(`Backup failed for ${table}: ${error.code || error.message}`);
    rows.push(...data);
    if (data.length < 500) break;
  }
  backup.tables[table] = rows;
}
const outputDir = path.join(root, 'artifacts', 'connected-database');
await mkdir(outputDir, { recursive: true });
const output = path.join(outputDir, `public-backup-${backup.createdAt.replaceAll(/[:.]/g, '-')}.json`);
await writeFile(output, JSON.stringify(backup), { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify({ output, tables: tables.length,
  rows: Object.values(backup.tables).reduce((total, rows) => total + rows.length, 0) }));
