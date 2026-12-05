import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSupabaseConfig, supabase } from '../src/supabase.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const adminEmail = 'mid@admin.midhealth.local';

function withoutTopLevelTransactions(source) {
  return source.replace(/^\s*(?:begin|commit);\s*$/gim, '').trim();
}

async function main() {
  if (!hasSupabaseConfig) throw new Error('Chưa cấu hình Supabase trong backend/.env.');

  const { data: admins, error } = await supabase.from('app_users')
    .select('firebase_uid,email,full_name,auth_provider,email_verified')
    .eq('email', adminEmail);
  if (error || admins?.length !== 1 || !admins[0].firebase_uid) {
    throw new Error('Không tìm thấy đúng một tài khoản admin hiện tại để khôi phục sau khi tạo lại database.');
  }

  const [schema, seed] = await Promise.all([
    readFile(path.join(root, 'supabase/schema.sql'), 'utf8'),
    readFile(path.join(root, 'supabase/seed.sql'), 'utf8'),
  ]);
  const admin = admins[0];
  const quote = value => `'${String(value ?? '').replaceAll("'", "''")}'`;
  const sql = [
    '-- MidHealth: reset toàn bộ public schema của Supabase hiện tại.',
    '-- Chạy toàn bộ tệp này một lần trong SQL Editor. Nếu có lỗi, transaction sẽ rollback.',
    '-- Tài khoản Firebase admin vẫn giữ nguyên; chỉ tạo lại bản ghi app_users.',
    'begin;',
    `do $$ begin if (select count(*) from public.app_users where email = ${quote(adminEmail)} and firebase_uid = ${quote(admin.firebase_uid)}) <> 1 then raise exception 'Sai project hoặc tài khoản admin đã thay đổi; hủy reset'; end if; end $$;`,
    'drop schema public cascade;',
    'create schema public;',
    'grant usage on schema public to anon, authenticated, service_role;',
    'grant all on schema public to postgres;',
    '-- Baseline schema',
    withoutTopLevelTransactions(schema),
    '-- Baseline seed',
    withoutTopLevelTransactions(seed),
    '-- Restore existing Firebase admin account',
    `insert into public.app_users (firebase_uid,email,full_name,role,status,auth_provider,email_verified) values (${quote(admin.firebase_uid)},${quote(admin.email)},${quote(admin.full_name || 'MidHealth Admin')},'admin','active',${quote(admin.auth_provider || 'password')},${admin.email_verified ? 'true' : 'false'});`,
    'commit;',
    '',
  ].join('\n\n');

  const output = path.join(root, 'artifacts', 'reset_midhealth_database.sql');
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, sql, { mode: 0o600 });
  console.log(`Đã tạo ${output}. Chạy toàn bộ tệp trong Supabase SQL Editor.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
