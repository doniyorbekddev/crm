import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * Zaxira ikki mustaqil bosqich: lokal nusxa Telegram'ga bog'liq emas, tashqi nusxa xatosi esa jim qolmaydi.
 * Haqiqiy skriptlar; `docker` va `curl` — o'rinbosar, Telegram'ga hech narsa yuborilmaydi.
 */
const repoRoot = path.resolve(import.meta.dirname, '../../..');
let app: string;

const executable = (name: string, body: string) => {
  const file = path.join(app, 'bin', name);
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
};
const run = (args: string[], env: Record<string, string> = {}) => {
  const result = spawnSync('bash', args, { cwd: app, encoding: 'utf8', env: { PATH: `${path.join(app, 'bin')}:${process.env.PATH}`, HOME: app, TMPDIR: app, CALLS: path.join(app, 'calls'), ...env } });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
};
const backups = () => readdirSync(path.join(app, 'backups')).sort();
const local = () => backups().filter((name) => /^crm-.*\.sql\.gz$/.test(name));
const status = () => readFileSync(path.join(app, 'backups/tashqi-nusxa.status'), 'utf8');

beforeEach(() => {
  app = mkdtempSync(path.join(os.tmpdir(), 'crm-offsite-'));
  mkdirSync(path.join(app, 'bin'));
  mkdirSync(path.join(app, 'backups'));
  cpSync(path.join(repoRoot, 'scripts'), path.join(app, 'scripts'), { recursive: true });
  writeFileSync(path.join(app, 'docker-compose.prod.yml'), '');
  writeFileSync(path.join(app, '.env.production'), 'POSTGRES_USER=u\nPOSTGRES_DB=d\nBACKUP_UPLOADS=0\nBACKUP_DAILY_REPORT=0\nBACKUP_TELEGRAM_CHAT_ID=-1\nTELEGRAM_BOT_TOKEN=maxfiy-token\nBACKUP_PASSPHRASE=sinov-uchun-uzun-kalit-123\n');
  executable('docker', 'case "$*" in *pg_dump*) head -c 6000 /dev/urandom | base64; echo "CREATE TABLE public.x ("; echo "-- PostgreSQL database dump complete" ;; *psql*) echo "${TABLES:-1}" ;; esac');
  executable('curl', 'cat >/dev/null; echo "$*" >> "$CALLS"; [ "${TG:-}" = "down" ] && { echo "curl: (28) Timeout" >&2; exit 28; }; echo \'{"ok":true}\'');
});
afterEach(() => rmSync(app, { recursive: true, force: true }));

describe('Zaxira: lokal va tashqi nusxa mustaqil', () => {
  it('Telegram ishlasa — 0, holat OK', () => {
    const result = run(['scripts/backup-db.sh']);
    expect(result.code, result.output).toBe(0);
    expect(status()).toMatch(/^OK/);
    expect(local()).toHaveLength(1);
  });

  it('Telegram ishlamasa — lokal nusxa butun qoladi, 3-kod va ogohlantirish; keyingi safar qayta yuboriladi', () => {
    const pending = 'crm-2020-01-01_00-00.sql.gz';
    writeFileSync(path.join(app, 'backups', pending), gzipSync('eski'));
    writeFileSync(path.join(app, 'backups/.tashqi-kutmoqda'), `backups/${pending}\n`);
    const down = run(['scripts/backup-db.sh'], { TG: 'down' });
    expect(down.code, down.output).toBe(3);
    expect(down.output).toContain('LOKAL ZAXIRA TAYYOR');
    expect(down.output).toContain('TASHQI NUSXA YUBORILMADI');
    expect(down.output).not.toContain('maxfiy-token');
    expect(status()).toMatch(/^XATO/);
    expect(local()).toHaveLength(2);
    expect(backups().filter((name) => name.includes('.enc'))).toEqual([]);

    rmSync(path.join(app, 'calls'), { force: true });
    const fresh = local().find((name) => name !== pending)!;
    expect(run(['scripts/backup-offsite.sh', `backups/${fresh}`]).code).toBe(0);
    const sent = readFileSync(path.join(app, 'calls'), 'utf8');
    expect(sent).toContain(fresh);
    expect(sent).toContain(pending);
    expect(status()).toMatch(/^OK/);
    expect(existsSync(path.join(app, 'backups/.tashqi-kutmoqda'))).toBe(false);
    expect(local()).toHaveLength(2);
  });

  it('ketma-ket ikki zaxira bir-birini bosib yozmaydi', () => {
    for (let index = 0; index < 2; index += 1) expect(run(['scripts/backup-db.sh'], { BACKUP_LOCAL_ONLY: '1' }).code).toBe(0);
    expect(local()).toHaveLength(2);
  });

  it('nusxadagi jadvallar soni bazadagidan kam bo‘lsa — nusxa saqlanmaydi va Telegram’ga ham ketmaydi', () => {
    const result = run(['scripts/backup-db.sh'], { TABLES: '2' });
    expect(result.code).toBe(1);
    expect(local()).toEqual([]);
    expect(existsSync(path.join(app, 'calls'))).toBe(false);
  });

  it('tozalash: oxirgi 7 nusxa va belgili nusxalar yoshidan qat’i nazar qoladi', () => {
    const old = new Date(Date.now() - 90 * 86_400_000);
    const put = (name: string) => {
      writeFileSync(path.join(app, 'backups', name), 'x');
      utimesSync(path.join(app, 'backups', name), old, old);
    };
    for (let day = 10; day < 20; day += 1) put(`crm-2020-01-${day}_22-00.sql.gz`);
    put('crm-2020-01-01_22-00-premigration.sql.gz');
    expect(run(['scripts/backup-db.sh']).code).toBe(0);
    const left = local();
    expect(left.filter((name) => name.includes('premigration'))).toHaveLength(1);
    expect(left.filter((name) => !name.includes('premigration'))).toHaveLength(7);
    expect(left).toContain('crm-2020-01-19_22-00.sql.gz');
    expect(left).not.toContain('crm-2020-01-13_22-00.sql.gz');
  });
});
