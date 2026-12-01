import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Uses an isolated local PostgreSQL cluster with Unix sockets only. Never reads
// .env or connects to the project's Supabase database. Skips if tools are absent.
let binaries;
try { binaries = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
catch { /* PostgreSQL is optional on developer machines. */ }
test('database enforces private storage, exclusive leases and exactly one durable start intent', { skip: !binaries }, async () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'konglo-pg-'));
  const pg = name => path.join(binaries, name);
  const cluster = path.join(directory, 'data');
  let started = false;
  const args = ['-h', directory, '-p', '55439', '-U', os.userInfo().username, '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'];
  const sql = command => execFileSync(pg('psql'), [...args, '-c', command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    execFileSync(pg('initdb'), ['-D', cluster, '--no-locale', '--encoding=UTF8', '--auth=trust'], { stdio: 'ignore' });
    execFileSync(pg('pg_ctl'), ['-D', cluster, '-l', path.join(directory, 'postgres.log'), '-o', `-k ${directory} -p 55439 -h ''`, '-w', 'start'], { stdio: 'ignore' }); started = true;
    sql(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text); alter table storage.objects enable row level security;
      grant usage on schema storage to anon,authenticated; grant all on storage.objects to anon,authenticated;
      create policy broad_existing_policy on storage.objects for all to authenticated using (true) with check (true);`);
    sql(readFileSync(new URL('../supabase/migrations/20261024150000_printer_automation.sql', import.meta.url), 'utf8'));
    sql(readFileSync(new URL('../supabase/migrations/20261024190000_printer_material.sql', import.meta.url), 'utf8'));
    sql(readFileSync(new URL('../supabase/migrations/20261130193000_printer_series_pause.sql', import.meta.url), 'utf8'));
    for (const migration of ['20261130200000_printer_clearance_notice', '20261130203000_telegram_clearance_check','20261201150000_printer_production', '20261202120000_printer_camera_position']) {
      sql(readFileSync(new URL(`../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'));
    }
    const user = '11111111-1111-1111-1111-111111111111';
    const template = '22222222-2222-2222-2222-222222222222';
    const tokenA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const tokenB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const runA = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    sql(`insert into auth.users values ('${user}');
      insert into public.printer_automation_templates(id,printer_id,name,file_name,storage_path,sha256,model,plate,created_by)
      values ('${template}','printer','Test','test.gcode.3mf','test',repeat('a',64),'P1S',1,'${user}');
      insert into storage.objects(bucket_id) values ('printer-automation'),('other');`);
    assert.equal(sql("set role authenticated; select count(*) from storage.objects where bucket_id='printer-automation'"), 'SET\n0');
    assert.equal(sql("set role authenticated; select count(*) from storage.objects where bucket_id='other'"), 'SET\n1');
    assert.throws(() => sql('set role authenticated; select * from public.printer_automation_templates'));
    assert.throws(() => sql(`set role authenticated; select public.claim_printer_automation('printer','${tokenA}')`));
    const configure = (mode, acknowledge = false) => sql(`select public.configure_printer_automation('printer','${template}','${mode}',2,'${user}',${acknowledge})`);
    configure('armed');
    assert.equal(sql("select material_requirement->>'type' from public.printer_automations"), 'PETG');
    assert.throws(() => sql("update public.printer_automations set material_requirement='{}'"));
    const pause = (paused, revision = 1) => sql(`select public.set_printer_series_paused('printer',${revision},${paused})`);
    sql(`select public.claim_printer_automation('printer','${tokenA}')`);
    assert.equal(pause(true), 't');
    assert.equal(sql(`select public.reserve_printer_automation_run('printer','${tokenA}',1,'${runA}')`), 'f');
    assert.equal(sql(`select public.claim_printer_automation('printer','${tokenB}')->>'printer_id'`), '');
    assert.equal(pause(false, 99), 'f');
    assert.equal(pause(false), 't');
    assert.equal(sql('select remaining_runs from public.printer_automations'), '2');
    const results = await Promise.all([tokenA, tokenB].map(token => promisify(execFile)(pg('psql'), [...args, '-c', `select public.claim_printer_automation('printer','${token}')->>'printer_id'`])));
    assert.equal(results.filter(r => r.stdout.trim() === 'printer').length, 1);
    const token = sql("select lease_token from public.printer_automations where printer_id='printer'");
    const revision = sql("select revision from public.printer_automations where printer_id='printer'");
    const reserve = () => sql(`select public.reserve_printer_automation_run('printer','${token}',${revision},'${runA}')`);
    assert.equal(reserve(), 't'); assert.equal(reserve(), 'f');
    assert.equal(sql('select count(*) from public.printer_automation_runs'), '1');
    assert.equal(sql('select remaining_runs from public.printer_automations'), '1');
    assert.equal(pause(true), 't');
    assert.equal(sql('select lease_token from public.printer_automations'), token);
    sql('update public.printer_automations set lease_token=null, lease_until=null');
    assert.equal(sql(`select public.claim_printer_automation('printer','${tokenA}')->>'phase'`), 'awaiting_start');
    assert.throws(() => configure('armed'));
    const requestCheck = rev => sql(`select public.request_printer_clearance_check('${runA}',${rev})`);
    assert.equal(requestCheck(revision), 'f');
    sql(`update public.printer_automations set phase='watching'; update public.printer_automation_runs set state='completed'`);
    const observe = (key, title, failed, start = 'now()') => sql(`select public.observe_printer_production('printer','task:${key}','${key}','${title}',${start},now(),${failed})`);
    observe('1','konglo-'+runA,false);
    observe('1','konglo-'+runA,false);
    assert.equal(sql('select count(*) from printer_production'),'1');
    assert.equal(sql('select count(*) from printer_production_stock'),'0');
    sql(`update printer_production set outcome='good',items='[{"name":"Deckel","quantity":9}]',reviewed_at=now() where task_id='1' and outcome='pending'`);
    observe('1','konglo-'+runA,false);
    observe('2','konglo-'+runA,true,"now()+interval '1 day'");
    assert.equal(sql("select count(*) from printer_production where outcome='failed' and machine_failed"),'1');
    assert.equal(sql('select quantity from printer_production_stock'),'9');
    sql(`update printer_production set items='[{"name":"Deckel","quantity":8}]' where task_id='1'`);
    assert.equal(sql('select quantity from printer_production_stock'),'8');
    assert.throws(()=>sql('set role authenticated; select * from printer_production_stock'));
    assert.equal(requestCheck(revision), 'f', 'paused series');
    assert.equal(pause(false), 't');
    assert.equal(requestCheck(99), 'f');
    sql(`select public.claim_printer_automation('printer','${tokenA}')`);
    assert.equal(requestCheck(revision), 't');
    assert.equal(sql('select lease_token from public.printer_automations'), '');
    assert.equal(requestCheck(revision), 'f', 'repeat callback');
    assert.equal(sql('select clearance_requested_at is not null from public.printer_automations'), 't');
    sql("update public.printer_automations set clearance_check=replace(clearance_check,'pending:','checked:')");
    assert.equal(requestCheck(revision), 'f', 'fresh checked clearance cannot be replayed');
    sql("update public.printer_automations set clearance_requested_at=now()-interval '31 minutes'");
    assert.equal(requestCheck(revision), 't', 'operator can reconfirm an expired clearance');
    assert.equal(sql("select clearance_requested_at > now()-interval '1 minute' from public.printer_automations"), 't');
    assert.equal(sql('select remaining_runs from public.printer_automations'), '1');
    assert.throws(() => sql(`set role authenticated; select public.request_printer_clearance_check('${runA}',1)`));
    configure('off'); configure('armed', true);
    assert.equal(sql('select series_paused from public.printer_automations'), 'f');
    assert.equal(reserve(), 'f', 'configuration revision invalidates old worker');
    sql(`select public.claim_printer_automation('printer','${tokenA}')`);
    const nextRevision = sql('select revision from public.printer_automations');
    sql("update public.printer_automations set lease_until=now()-interval '1 second'");
    assert.equal(sql(`select public.reserve_printer_automation_run('printer','${tokenA}',${nextRevision},'dddddddd-dddd-dddd-dddd-dddddddddddd')`), 'f');
  } finally {
    if (started) execFileSync(pg('pg_ctl'), ['-D', cluster, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    rmSync(directory, { recursive: true, force: true });
  }
});
