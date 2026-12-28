/**
 * Migratsiya himoyasi: SQL matnini bazaga yetmasdan oldin tekshiradi (Sales 0-bosqich, "ma'lumot yo'qolmasin").
 *
 * Uch natija:
 *   BLOCK   — ma'lumotni yo'q qiladi (DROP TABLE/COLUMN, TRUNCATE, DELETE, ID almashtirish...). Tasdiq bilan ham o'tmaydi.
 *   REVIEW  — ma'lumotni o'zgartirishi yoki eski kodni buzishi mumkin (UPDATE, tur almashtirish, DO bloki...).
 *             Faqat `migration-guard.json` dagi yozma tasdiq bilan o'tadi; tasdiq SQL matnining sha256'iga bog'langan —
 *             matn keyin o'zgarsa, tasdiq kuchini yo'qotadi.
 *   (hech narsa) — faqat qo'shadi: yangi jadval, yangi ustun, yangi indeks, yangi enum qiymati.
 *
 * Tanilmagan buyruq xavfsiz deb hisoblanmaydi — REVIEW bo'ladi.
 */
import { createHash } from 'node:crypto';

export type Severity = 'BLOCK' | 'REVIEW';

export interface Finding {
  severity: Severity;
  rule: string;
  message: string;
  statement: string;
}

export interface Approval {
  sha256: string;
  approvedBy: string;
  approvedAt: string;
  reason: string;
  /** Tasdiqlangan qoidalar (Finding.rule) */
  rules: string[];
  /** Mavjud qatorlarining qiymati o'zgarishi kutilgan jadvallar — oldin/keyin solishtirish shularni xato demaydi */
  mayChange?: string[];
}

export interface GuardConfig {
  /** Himoya joriy qilinguncha qo'llangan migratsiyalar: nomi → sha256. Ular qayta baholanmaydi, lekin o'zgartirilmaydi ham. */
  baseline: Record<string, string>;
  approvals: Record<string, Approval>;
}

export interface MigrationFile {
  name: string;
  sql: string;
}

export interface GuardProblem {
  migration: string;
  severity: Severity | 'CONFIG';
  message: string;
  statement?: string;
}

export function sha256(text: string): string {
  // Windows'da ochilgan nusxada CRLF bo'lishi mumkin — mazmun bir xil
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

interface Statement {
  /** Izohsiz, matn qiymatlari '' ga almashtirilgan; qo'shtirnoqli nomlar saqlangan */
  text: string;
  /** Dollar-qo'shtirnoq ($$ ... $$) ichidagi kod — alohida tekshiriladi */
  bodies: string[];
}

/** SQL'ni buyruqlarga ajratadi: izoh va matn ichidagi "DROP TABLE" xato topilma bermaydi, yashirilgani esa qolib ketmaydi. */
export function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let text = '';
  let bodies: string[] = [];
  const push = () => {
    if (text.trim() !== '') statements.push({ text: text.replace(/\s+/g, ' ').trim(), bodies });
    text = '';
    bodies = [];
  };

  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      text += ' ';
    } else if (char === '/' && next === '*') {
      // PostgreSQL'da blok izoh ichma-ich bo'lishi mumkin
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql.startsWith('/*', i)) {
          depth += 1;
          i += 2;
        } else if (sql.startsWith('*/', i)) {
          depth -= 1;
          i += 2;
        } else i += 1;
      }
      text += ' ';
    } else if (char === "'") {
      const escapes = /(^|[^A-Za-z0-9_"])E$/i.test(text);
      i += 1;
      while (i < sql.length) {
        if (escapes && sql[i] === '\\') i += 2;
        else if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i += 1;
      }
      i += 1;
      text += "''";
    } else if (char === '"') {
      let end = i + 1;
      while (end < sql.length) {
        if (sql[end] === '"' && sql[end + 1] === '"') end += 2;
        else if (sql[end] === '"') break;
        else end += 1;
      }
      text += sql.slice(i, end + 1);
      i = end + 1;
    } else if (char === '$' && !/[A-Za-z0-9_]$/.test(text)) {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const close = sql.indexOf(tag, i + tag.length);
        const end = close === -1 ? sql.length : close;
        bodies.push(sql.slice(i + tag.length, end));
        i = end + tag.length;
        text += "''";
      } else {
        text += char;
        i += 1;
      }
    } else if (char === ';') {
      push();
      i += 1;
    } else {
      text += char;
      i += 1;
    }
  }
  push();
  return statements;
}

/** Kalit so'zlar uchun: qo'shtirnoqli nomlar (masalan "delete") kalit so'z bilan adashmasin */
function keywords(text: string): string {
  return text.replace(/"(?:[^"]|"")*"/g, '"n"').toUpperCase();
}

const NAME = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;

function tableOf(text: string, pattern: RegExp): string | null {
  const raw = pattern.exec(text)?.[1];
  return raw ? raw.replace(/^(?:"public"|public)\./i, '').replaceAll('"', '') : null;
}

/** Bitta migratsiya matnidagi xavfli buyruqlar */
export function inspectSql(sql: string): Finding[] {
  const findings: Finding[] = [];
  const statements = splitStatements(sql);
  // Shu migratsiyaning o'zida yaratilgan jadval bo'sh — unga cheklov qo'shish eski ma'lumotga ta'sir qilmaydi
  const created = new Set<string>();
  for (const { text } of statements) {
    const table = tableOf(text, new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?((?:${NAME}\.)?${NAME})`, 'i'));
    if (table) created.add(table);
  }

  for (const { text, bodies } of statements) {
    const upper = keywords(text);
    const add = (severity: Severity, rule: string, message: string) => {
      findings.push({ severity, rule, message, statement: text.length > 160 ? `${text.slice(0, 157)}...` : text });
    };
    const block = (rule: string, message: string) => add('BLOCK', rule, message);
    const review = (rule: string, message: string) => add('REVIEW', rule, message);

    // --- Ma'lumotni yo'q qiladigan amallar: buyruqning istalgan joyida (WITH ... DELETE ham) ---
    if (/\bTRUNCATE\b/.test(upper)) block('truncate', 'TRUNCATE jadvalni bo‘shatadi');
    if (/\bDELETE\s+FROM\b/.test(upper)) block('delete', 'DELETE mavjud yozuvlarni o‘chiradi');
    if (/^MERGE\b/.test(upper)) block('merge', 'MERGE yozuvlarni o‘chirishi va ustidan yozishi mumkin');
    if (/^DROP\s+(TABLE|SCHEMA|DATABASE|SEQUENCE|TYPE|DOMAIN|OWNED|EXTENSION|MATERIALIZED)\b/.test(upper)) {
      block('drop-object', 'DROP jadval, tur yoki ketma-ketlikni ma’lumoti bilan yo‘q qiladi');
    }
    if (/\bSESSION_REPLICATION_ROLE\b|\bDISABLE\s+TRIGGER\b/.test(upper)) block('disable-fk', 'Tashqi kalit tekshiruvini o‘chirib qo‘yadi');
    if (/\bUPDATE\b.*\bSET\b/.test(upper) && /\bSET\s+(?:[^;]*,\s*)?"?id"?\s*=/i.test(text)) block('change-id', 'Mavjud yozuv ID’si almashtiriladi');
    if (/^(BEGIN|START TRANSACTION|COMMIT|END|ROLLBACK|ABORT)\b/.test(upper)) {
      block('transaction', 'Migratsiya tranzaksiyani qo‘lda yopmasin: xato bo‘lsa, yarmi bazada qolib ketadi');
    }

    const isAlterTable = /^ALTER\s+TABLE\b/.test(upper);
    const alterTarget = isAlterTable ? tableOf(text, new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?((?:${NAME}\.)?${NAME})`, 'i')) : null;
    const onNewTable = alterTarget !== null && created.has(alterTarget);

    if (isAlterTable) {
      // COLUMN so'zi shart emas: ALTER TABLE t DROP "x" ham ustunni o'chiradi
      for (const match of upper.matchAll(/\bDROP\s+(\S+)/g)) {
        const what = match[1]!;
        if (what === 'CONSTRAINT') review('drop-constraint', 'Cheklov olib tashlanadi — bog‘lanish himoyasi yo‘qolishi mumkin');
        else if (!/^(NOT|DEFAULT|IDENTITY|EXPRESSION)[,;]?$/.test(what)) block('drop-column', 'Ustun ma’lumoti bilan o‘chiriladi');
      }
      if (/\bRENAME\b/.test(upper)) review('rename', 'Nom o‘zgarsa, orqaga qaytarilgan eski kod ishlamaydi');
      if (/\bALTER\s+(COLUMN\s+)?\S+\s+(SET\s+DATA\s+)?TYPE\b/.test(upper)) review('column-type', 'Ustun turi almashadi — qiymat yaxlitlanishi yoki kesilishi mumkin');
      if (!onNewTable) {
        if (/\bSET\s+NOT\s+NULL\b/.test(upper)) review('set-not-null', 'Mavjud ustun majburiy bo‘ladi — eski kod yozolmay qoladi');
        // DECIMAL(14,2) ichidagi vergul ustunni ikkiga bo'lib yubormasin
        for (const clause of upper.replace(/\([^()]*\)/g, '').split(',')) {
          if (/\bADD\s+(COLUMN\s+)?(IF\s+NOT\s+EXISTS\s+)?"N"/.test(clause) && /\bNOT\s+NULL\b/.test(clause) && !/\bDEFAULT\b/.test(clause)) {
            review('required-column', 'Standart qiymatsiz majburiy ustun — eski kod yangi yozuv qo‘sha olmaydi');
          }
        }
        if (/\bADD\s+(CONSTRAINT\s+\S+\s+)?(CHECK|UNIQUE|EXCLUDE|PRIMARY\s+KEY)\b/.test(upper)) review('new-constraint', 'Mavjud jadvalga yangi cheklov — eski yozuv yoki eski kod mos kelmasligi mumkin');
      }
    }
    if (isAlterTable || /^CREATE\s+TABLE\b/.test(upper)) {
      if (/\bON\s+DELETE\s+CASCADE\b/.test(upper)) review('cascade', 'ON DELETE CASCADE: asosiy yozuv o‘chsa, tarix ham ketadi (RESTRICT yoki SET NULL afzal)');
    }

    if (/\bUPDATE\b.*\bSET\b/.test(upper) && !/\bDELETE\s+FROM\b/.test(upper) && !isAlterTable && !/^CREATE\b/.test(upper)) {
      review('update', 'Mavjud yozuvlar qiymati o‘zgaradi');
    }
    if (/^CREATE\s+UNIQUE\s+INDEX\b/.test(upper)) {
      const table = tableOf(text, new RegExp(String.raw`\bON (?:ONLY )?((?:${NAME}\.)?${NAME})`, 'i'));
      if (table === null || !created.has(table)) review('unique-index', 'Mavjud jadvalga takrorlanmaslik sharti — dublikat bo‘lsa migratsiya yiqiladi');
    }
    if (/^ALTER\s+TYPE\b/.test(upper) && !/\bADD\s+VALUE\b/.test(upper)) review('alter-type', 'Mavjud enum/tur o‘zgaradi');
    if (/^DROP\b/.test(upper) && !/^DROP\s+(TABLE|SCHEMA|DATABASE|SEQUENCE|TYPE|DOMAIN|OWNED|EXTENSION|MATERIALIZED)\b/.test(upper)) {
      review('drop-other', 'Indeks, trigger yoki funksiya olib tashlanadi');
    }
    if (bodies.length > 0 || /^(DO|EXECUTE|CALL)\b/.test(upper) || /^CREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|PROCEDURE|TRIGGER|RULE)\b/.test(upper)) {
      review('procedural', 'Dastur bloki — natijasini matndan to‘liq bilib bo‘lmaydi');
      for (const body of bodies) {
        // Blok ichidagi BEGIN/END va IF — tranzaksiya emas; faqat yo'q qiluvchi amallar olinadi
        const inner = keywords(body.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' '));
        if (/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bDROP\s+(TABLE|COLUMN|SCHEMA|TYPE|SEQUENCE|DATABASE)\b/.test(inner)) {
          block('procedural-destructive', 'Dastur bloki ichida o‘chirish buyrug‘i bor');
        }
      }
    }

    const known =
      /^(CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX|TYPE|SEQUENCE|EXTENSION|VIEW|OR\s+REPLACE|FUNCTION|PROCEDURE|TRIGGER|RULE)|ALTER\s+(TABLE|TYPE)|DROP|COMMENT\s+ON|INSERT\s+INTO|SET|SELECT|WITH|UPDATE|DELETE|TRUNCATE|MERGE|DO|EXECUTE|CALL|BEGIN|START|COMMIT|END|ROLLBACK|ABORT)\b/.test(
        upper,
      );
    if (!known) review('unknown', 'Tanilmagan buyruq — qo‘lda ko‘rib chiqilsin');
  }
  return findings;
}

/** Barcha migratsiyalarni tekshiradi: yangilari qoidalar bo'yicha, eskilari — o'zgartirilmaganligi bo'yicha */
export function checkMigrations(files: readonly MigrationFile[], config: GuardConfig): GuardProblem[] {
  const problems: GuardProblem[] = [];
  const names = new Set(files.map((file) => file.name));

  for (const name of Object.keys(config.baseline)) {
    if (!names.has(name)) problems.push({ migration: name, severity: 'CONFIG', message: 'Oldin qo‘llangan migratsiya fayli yo‘qolgan' });
  }

  for (const { name, sql } of files) {
    const baseline = config.baseline[name];
    if (baseline !== undefined) {
      if (baseline !== sha256(sql)) problems.push({ migration: name, severity: 'CONFIG', message: 'Oldin qo‘llangan migratsiya matni o‘zgartirilgan — yangi migratsiya yozing' });
      continue;
    }

    const findings = inspectSql(sql);
    const approval = config.approvals[name];
    const approvalValid = approval !== undefined && approval.sha256 === sha256(sql);
    if (approval && !approvalValid) {
      problems.push({ migration: name, severity: 'CONFIG', message: 'Tasdiq eski matnga berilgan (sha256 mos emas) — qayta ko‘rib chiqilsin' });
    }
    if (approval && (!approval.approvedBy.trim() || !approval.approvedAt.trim() || approval.reason.trim().length < 10)) {
      problems.push({ migration: name, severity: 'CONFIG', message: 'Tasdiqda kim, qachon va sabab (kamida 10 belgi) yozilishi shart' });
    }
    for (const finding of findings) {
      if (finding.severity === 'REVIEW' && approvalValid && approval.rules.includes(finding.rule)) continue;
      problems.push({ migration: name, severity: finding.severity, message: `[${finding.rule}] ${finding.message}`, statement: finding.statement });
    }
  }
  return problems;
}
