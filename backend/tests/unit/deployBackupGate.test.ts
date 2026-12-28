import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * deploy/deploy.sh: CI yashil bo'lmasa, zaxira olinmasa yoki tiklanmasa, himoya faol bo'lmasa — hech narsa almashmaydi.
 * Birinchi o'rnatish (deploy/bootstrap.sh) va himoyadan oldingi deploy.sh (fixtures/legacy-deploy.sh) ham shu yerda.
 * Haqiqiy deploy.sh, bootstrap.sh, backup-db.sh va backup-offsite.sh vaqtinchalik git repoda ishga tushiriladi; `docker` va `curl` —
 * chaqiruvlarni yozib boradigan o'rinbosar, tashqi tizimga hech narsa ulanmaydi.
 */
const repoRoot = path.resolve(import.meta.dirname, '../../..');
let sandbox: string;
let app: string;
let previous: string;
let target: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function executable(file: string, body: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

/** Himoyali kod: haqiqiy skriptlar; safe-migrate va verify-backup — o'rinbosar (haqiqiysi safeMigrate.test.ts da) */
function protect(origin: string): void {
  for (const file of ['deploy/deploy.sh', 'deploy/bootstrap.sh', 'deploy/rollback.sh', 'scripts/backup-db.sh', 'scripts/backup-offsite.sh']) cpSync(path.join(repoRoot, file), path.join(origin, file));
  cpSync(path.join(repoRoot, 'scripts/lib'), path.join(origin, 'scripts/lib'), { recursive: true });
  executable(path.join(origin, 'scripts/safe-migrate.sh'), 'echo "safe-migrate $1" >> "$CALLS"; exit "${SAFE_RC:-0}"');
  executable(path.join(origin, 'scripts/verify-backup.sh'), 'echo "verify-backup $1" >> "$CALLS"; exit "${VERIFY_RC:-0}"');
  mkdirSync(path.join(origin, 'backend/prisma'), { recursive: true });
  writeFileSync(path.join(origin, 'backend/prisma/checkMigrations.ts'), '');
  writeFileSync(path.join(origin, 'backend/Dockerfile'), 'CMD checkMigrations.ts --require-gate\n');
}

function setup(legacy = false): void {
  sandbox = mkdtempSync(path.join(os.tmpdir(), 'crm-deploy-test-'));
  const origin = path.join(sandbox, 'origin');
  app = path.join(sandbox, 'app');
  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  if (legacy) cpSync(path.join(import.meta.dirname, '../fixtures/legacy-deploy.sh'), path.join(origin, 'deploy/deploy.sh'));
  else protect(origin);
  writeFileSync(path.join(origin, 'docker-compose.prod.yml'), 'services: {}\n');
  writeFileSync(path.join(origin, '.gitignore'), '.env.production\nbackups/\n.deploy/\ndeploy/.protection-active\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'eski');
  git(sandbox, 'clone', '-q', origin, app);
  previous = git(app, 'rev-parse', 'HEAD');
  protect(origin);
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'yangi');
  target = git(origin, 'rev-parse', 'HEAD');
  writeFileSync(path.join(app, '.env.production'), 'POSTGRES_USER=u\nPOSTGRES_DB=d\nBACKUP_UPLOADS=0\n');

  executable(
    path.join(sandbox, 'bin/docker'),
    `echo "docker $*" >> "$CALLS"
case "$*" in
  *pg_dump*)
    [ "\${DUMP_FAILS:-}" = "yes" ] && { echo "connection refused" >&2; exit 1; }
    head -c 6000 /dev/urandom | base64; echo "-- PostgreSQL database dump complete" ;;
  *psql*) echo 0 ;;
  *--self-test*) [ "\${GUARD_OFF:-}" = "yes" ] || echo "HIMOYA FAOL v1" ;;
  *"run --rm migrate") [ -f deploy/.protection-active ] || { echo "himoya o'rnatilmagan" >&2; exit 1; } ;;
  *"ps --status running -q postgres"*) echo pg ;;
  *" up -d"*) [ "\${UP_FAILS:-}" = "yes" ] && [ ! -f up-failed ] && { touch up-failed; exit 1; } ;;
esac
exit 0`,
  );
  executable(
    path.join(sandbox, 'bin/curl'),
    `case "$*" in
  *actions/workflows/*)
    [ "\${WF:-}" = "down" ] && exit 22
    case "$*" in *"\${WF_ACTIVE:-hech-qaysi}"*) echo '{"state":"active"}' ;; *) echo '{"state":"disabled_manually"}' ;; esac ;;
  *api.github.com*)
    [ "\${CI:-}" = "down" ] && exit 22
    sha="$(printf '%s' "$*" | sed -n 's/.*head_sha=\\([0-9a-f]*\\).*/\\1/p')"
    [ "\${CI:-}" = "none" ] && { echo '{"workflow_runs":[]}'; exit 0; }
    printf '{"workflow_runs":[{"name":"CI","head_sha":"%s","event":"%s","head_branch":"main","created_at":"1","status":"%s","conclusion":%s}]}' "$sha" "\${CI_EVENT:-push}" "\${CI_STATUS:-completed}" "\${CI_RESULT:-\\"success\\"}" ;;
  *" -K -"*) echo "telegram" >> "$CALLS"; echo "curl: (28) Timeout" >&2; exit 28 ;;
  *) echo '{"database":"up"}' ;;
esac`,
  );
  executable(path.join(sandbox, 'bin/flock'), 'exit 0');
}

beforeEach(() => setup());
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

function deploy(env: Record<string, string> = {}, command = ['deploy/deploy.sh', target]) {
  const calls = path.join(sandbox, 'calls.log');
  const run = spawnSync('bash', command, {
    cwd: app,
    encoding: 'utf8',
    env: { PATH: `${path.join(sandbox, 'bin')}:${process.env.PATH}`, HOME: sandbox, TMPDIR: sandbox, CALLS: calls, HEALTH_RETRIES: '1', HEALTH_DELAY: '0', ...env },
  });
  const log = existsSync(calls) ? readFileSync(calls, 'utf8') : '';
  return { code: run.status, output: run.stdout + run.stderr, calls: log, head: git(app, 'rev-parse', 'HEAD') };
}

const replaced = (calls: string) => /docker .* up -d/.test(calls);
const marker = () => existsSync(path.join(app, 'deploy/.protection-active'));

describe('deploy.sh: zaxirasiz deploy yo‘q', () => {
  it('zaxira olinmasa: migratsiya va konteyner almashtirish boshlanmaydi, kod oldingi commitda qoladi', () => {
    const result = deploy({ DUMP_FAILS: 'yes' });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('ZAXIRA OLINMADI');
    expect(result.calls).toContain('pg_dump');
    expect(result.calls).not.toContain('safe-migrate');
    expect(result.calls).not.toContain('run --rm migrate');
    expect(replaced(result.calls)).toBe(false);
    expect(result.head).toBe(previous);
    expect(readFileSync(path.join(app, '.deploy/history.log'), 'utf8')).toContain('backup-failed');
  });

  it('FIRST_DEPLOY=yes ishlab turgan serverda zaxirani chetlab o‘tmaydi', () => {
    mkdirSync(path.join(app, '.deploy'), { recursive: true });
    writeFileSync(path.join(app, '.deploy/last-good'), previous);
    const result = deploy({ DUMP_FAILS: 'yes', FIRST_DEPLOY: 'yes' });
    expect(result.code).toBe(1);
    expect(result.calls).not.toContain('safe-migrate');
  });

  it.each([
    ['1', 'asosiy bazaga tegilmadi'],
    ['2', 'Migratsiya xatosi'],
    ['3', 'FARQ BOR'],
    ['4', 'BACKEND QAYTA YOQILMADI'],
  ])('safe-migrate %s kodi bilan to‘xtasa, yangi versiya chiqmaydi', (code, message) => {
    const result = deploy({ SAFE_RC: code });
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
    expect(replaced(result.calls)).toBe(false);
    expect(result.head).toBe(previous);
  });

  it('hammasi joyida: zaxira → tiklab ko‘rish → build → himoya sinovi → safe-migrate → ruxsatlar → almashtirish tartibida', () => {
    const result = deploy();
    expect(result.code, result.output).toBe(0);
    const order = ['pg_dump', 'verify-backup backups/crm-', ' build', '--self-test', 'safe-migrate backups/crm-', 'db:sync-permissions', 'up -d'].map((step) => result.calls.indexOf(step));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(result.head).toBe(target);
    expect(readFileSync(path.join(app, '.deploy/last-good'), 'utf8').trim()).toBe(target);
  });
});

describe('deploy.sh: CI va himoya faol bo‘lmasa boshlanmaydi', () => {
  it.each([
    ['CI yiqilgan', { CI_RESULT: '"failure"' }],
    ['CI bekor qilingan', { CI_RESULT: '"cancelled"' }],
    ['CI hali ketmoqda', { CI_STATUS: 'in_progress', CI_RESULT: 'null' }],
    ['CI umuman yo‘q', { CI: 'none' }],
    ['GitHub javob bermadi', { CI: 'down' }],
    ['faqat PR yurishi yashil', { CI_EVENT: 'pull_request' }],
  ])('%s — hech narsa boshlanmaydi', (_name, env) => {
    const result = deploy(env);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('yashil emas');
    expect(result.calls).toBe('');
    expect(result.head).toBe(previous);
  });

  it('zaxira tiklanmasa — build ham boshlanmaydi', () => {
    const result = deploy({ VERIFY_RC: '1' });
    expect(result.code).toBe(1);
    expect(result.output).toContain('ZAXIRA TIKLANMADI');
    expect(result.calls).not.toMatch(/ build|safe-migrate/);
    expect(result.head).toBe(previous);
  });

  it('yangi image’da himoya ishlamasa — migratsiya boshlanmaydi', () => {
    const result = deploy({ GUARD_OFF: 'yes' });
    expect(result.code).toBe(1);
    expect(result.output).toContain('himoyasi faol emas');
    expect(result.calls).not.toContain('safe-migrate');
    expect(marker()).toBe(false);
  });

  it('Telegram ishlamasa: lokal zaxira joyida, deploy davom etadi, ogohlantirish chiqadi', () => {
    writeFileSync(path.join(app, '.env.production'), 'POSTGRES_USER=u\nPOSTGRES_DB=d\nBACKUP_UPLOADS=0\nBACKUP_TELEGRAM_CHAT_ID=-1\nTELEGRAM_BOT_TOKEN=test\nBACKUP_PASSPHRASE=sinov-uchun-uzun-kalit-123\n');
    const result = deploy();
    expect(result.code, result.output).toBe(0);
    expect(result.calls).toContain('telegram');
    expect(result.output).toContain('TASHQI NUSXA YUBORILMADI');
    expect(readdirSync(path.join(app, 'backups')).filter((name) => /^crm-.*\.sql\.gz$/.test(name))).toHaveLength(1);
    expect(readFileSync(path.join(app, 'backups/tashqi-nusxa.status'), 'utf8')).toMatch(/^XATO/);
  });

  it('konteynerlarni almashtirish yiqilsa — oldingi versiyaga qaytadi', () => {
    const result = deploy({ UP_FAILS: 'yes' });
    expect(result.code).toBe(1);
    expect(result.output).toContain('tiklandi va CRM ishlayapti');
    expect(result.head).toBe(previous);
    expect(readFileSync(path.join(app, '.deploy/pull-failed'), 'utf8')).toBe(target);
  });
});

describe('Birinchi o‘rnatish: serverda hali eski deploy.sh turibdi', () => {
  beforeEach(() => {
    rmSync(sandbox, { recursive: true, force: true });
    setup(true);
    git(app, 'fetch', '-q', 'origin');
    writeFileSync(path.join(sandbox, 'bootstrap.sh'), git(app, 'show', `${target}:deploy/bootstrap.sh`));
  });
  const pause = () => {
    mkdirSync(path.join(app, '.deploy'), { recursive: true });
    writeFileSync(path.join(app, '.deploy/pull-disabled'), '');
  };
  const bootstrap = (env: Record<string, string> = {}, ...args: string[]) => deploy({ MIN_FREE_MB: '1', ...env }, [path.join(sandbox, 'bootstrap.sh'), ...args, target]);

  it.each([['zaxira olingan', {}], ['zaxira olinmagan (eski skript buni e’tiborsiz qoldiradi)', { DUMP_FAILS: 'yes' }]])('eski deploy.sh yangi kodni o‘rnata olmaydi: %s', (_name, env) => {
    const result = deploy(env as Record<string, string>);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('eski versiyada ishlashda davom etmoqda');
    expect(replaced(result.calls)).toBe(false);
    expect(result.head).toBe(previous);
    expect(marker()).toBe(false);
  });

  it('avtomatik deploy to‘xtatilmagan yoki CI yashil bo‘lmasa — bootstrap boshlanmaydi', () => {
    expect(bootstrap().output).toContain('avtomatik deploy yoqilgan');
    pause();
    expect(bootstrap({ CI_RESULT: '"failure"' }).output).toContain('CI yashil emas');
    const last = bootstrap({ CI: 'down' });
    expect(last.code).toBe(1);
    expect(last.calls).not.toMatch(/pg_dump| build| up -d/);
    expect(last.head).toBe(previous);
  });

  it.each([
    ['Deploy (production) yoqilgan', { WF_ACTIVE: 'deploy-production.yml' }, 'deploy-production.yml yoqilgan'],
    ['Health watch yoqilgan', { WF_ACTIVE: 'health-watch.yml' }, 'health-watch.yml yoqilgan'],
    ['holatini bilib bo‘lmadi', { WF: 'down' }, 'holatini bilib bo\'lmadi'],
  ])('GitHub deploy boshlay oladigan holatda bootstrap to‘xtaydi: %s', (_name, env, message) => {
    pause();
    const result = bootstrap(env as Record<string, string>);
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
    expect(result.calls).toBe('');
    expect(result.head).toBe(previous);
  });

  it('--check hech narsani o‘zgartirmaydi', () => {
    pause();
    const result = bootstrap({}, '--check');
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('TAYYOR');
    expect(result.calls).not.toMatch(/pg_dump| build| up -d| run /);
    expect(result.head).toBe(previous);
  });

  it('bootstrap yangi deploy.sh bilan o‘rnatadi, belgi qo‘yiladi, avtomatik deploy to‘xtagan holda qoladi', () => {
    pause();
    const result = bootstrap();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('HIMOYA FAOL');
    expect(result.calls).toContain('verify-backup');
    expect(result.calls).toContain('safe-migrate');
    expect(result.head).toBe(target);
    expect(marker()).toBe(true);
    expect(existsSync(path.join(app, '.deploy/pull-disabled'))).toBe(true);
  });

  it('himoyasiz versiyaga qaytilsa belgi olib tashlanadi — eski deploy.sh yana to‘xtaydi', () => {
    pause();
    expect(bootstrap().code).toBe(0);
    const back = deploy({}, ['deploy/rollback.sh', previous]);
    expect(back.code, back.output).toBe(0);
    expect(back.head).toBe(previous);
    expect(marker()).toBe(false);
    expect(readFileSync(path.join(app, '.deploy/pull-failed'), 'utf8')).toBe(target);
    expect(deploy().code).toBe(1);
  });
});

it('"./" bilan chaqiriladigan skriptlar git’da bajariluvchi: belgisiz serverda "Permission denied" bilan to‘xtaydi', () => {
  const tracked = git(repoRoot, 'ls-files', '-s', 'deploy', 'scripts').split('\n').map((line) => line.split(/\s+/));
  const shell = tracked.filter(([, , , file]) => file!.endsWith('.sh'));
  const called = new Set(shell.flatMap(([, , , file]) => [...readFileSync(path.join(repoRoot, file!), 'utf8').matchAll(/(?<!bash )\.\/((?:scripts|deploy)\/[\w-]+\.sh)/g)].map((match) => match[1]!)));
  expect(called.size).toBeGreaterThan(5);
  expect(shell.filter(([mode, , , file]) => called.has(file!) && mode !== '100755').map(([, , , file]) => file)).toEqual([]);
});
