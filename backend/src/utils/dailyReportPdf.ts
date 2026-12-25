import PDFDocument from 'pdfkit';
import type { DailyReport } from '../services/dailyReport.service.js';

const MARGIN = 48;
const COLORS = { text: '#0f172a', muted: '#64748b', line: '#e2e8f0', accent: '#4f46e5', bad: '#b91c1c', good: '#047857', panel: '#f8fafc' };
const WEEK_DAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

/** PDF'ning standart shrifti faqat lotin belgilarini biladi: o‘zbekcha tutuq belgilari moslanadi, qolgani "?" bo'ladi */
export function pdfText(value: string): string {
  return value
    .replace(/[\u02BB\u02BD`]/g, '\u2018')
    .replace(/\u02BC/g, '\u2019')
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[^\u0020-\u007E\u00A1-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '?');
}

export function pdfMoney(value: number): string {
  return `${String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
}

/** Kunlik hisobot — A4, telefonda ham o'qiladigan o'lchamda */
export function renderDailyReportPdf(report: DailyReport): Promise<Buffer> {
  const [year, month, dayOfMonth] = report.date.split('-');
  const dateLabel = `${dayOfMonth}.${month}.${year}`;
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Title: pdfText(`Kunlik hisobot ${dateLabel}`), Author: pdfText(report.academyName) } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - MARGIN;
  const need = (height: number) => {
    if (doc.y + height > bottom) doc.addPage();
  };
  const heading = (title: string) => {
    need(64);
    doc.moveDown(0.9).font('Helvetica-Bold').fontSize(14).fillColor(COLORS.accent).text(pdfText(title), MARGIN).moveDown(0.35);
  };
  /** Chapda matn, o'ngda qiymat; uzun matn keyingi qatorga o'tadi */
  const row = (label: string, value: string, options: { bold?: boolean; color?: string; detail?: string } = {}) => {
    const valueWidth = 170;
    const labelWidth = width - valueWidth - 8;
    doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11.5);
    const lineHeight = Math.max(doc.heightOfString(pdfText(label), { width: labelWidth }), 14) + 7;
    const detail = options.detail ? pdfText(options.detail) : '';
    const height = lineHeight + (detail ? doc.font('Helvetica').fontSize(10.5).heightOfString(detail, { width }) + 4 : 0);
    need(height);
    doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11.5);
    const top = doc.y;
    doc.fillColor(COLORS.text).text(pdfText(label), MARGIN, top + 3, { width: labelWidth });
    doc.fillColor(options.color ?? COLORS.text).text(pdfText(value), MARGIN + width - valueWidth, top + 3, { width: valueWidth, align: 'right' });
    if (detail) doc.font('Helvetica').fontSize(10.5).fillColor(options.color ?? COLORS.muted).text(detail, MARGIN, top + lineHeight - 1, { width });
    doc.moveTo(MARGIN, top + height).lineTo(MARGIN + width, top + height).lineWidth(0.5).strokeColor(COLORS.line).stroke();
    doc.x = MARGIN;
    doc.y = top + height;
  };
  const note = (text: string) => {
    doc.font('Helvetica').fontSize(10.5);
    need(doc.heightOfString(pdfText(text), { width }) + 6);
    doc.fillColor(COLORS.muted).text(pdfText(text), MARGIN, doc.y + 3, { width });
  };

  doc.font('Helvetica').fontSize(11).fillColor(COLORS.muted).text(pdfText(report.academyName)).moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(23).fillColor(COLORS.text).text('Kunlik hisobot');
  doc.font('Helvetica').fontSize(12).fillColor(COLORS.muted).text(pdfText(`${dateLabel}, ${WEEK_DAYS[new Date(`${report.date}T00:00:00Z`).getUTCDay()]}`));

  // Asosiy to'rt raqam
  const { lessons, money, sales, students } = report;
  const tiles: Array<[string, string]> = [
    ['Tushum', pdfMoney(money.income)],
    ['Belgilangan dars', `${lessons.marked} / ${lessons.scheduled}`],
    ['Qo‘ng‘iroqlar', String(sales.calls)],
    ['Faol o‘quvchilar', String(students.active)],
  ];
  const tileWidth = (width - 30) / 4;
  const tileTop = doc.y + 14;
  tiles.forEach(([label, value], index) => {
    const x = MARGIN + index * (tileWidth + 10);
    doc.roundedRect(x, tileTop, tileWidth, 54, 6).fillAndStroke(COLORS.panel, COLORS.line);
    doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.muted).text(pdfText(label), x + 9, tileTop + 10, { width: tileWidth - 14, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(value.length > 13 ? 11 : 14).fillColor(COLORS.text).text(pdfText(value), x + 9, tileTop + 28, { width: tileWidth - 14, lineBreak: false });
  });
  doc.x = MARGIN;
  doc.y = tileTop + 58;

  heading('Pul');
  for (const item of money.byMethod) row(`${item.label} (${item.count} ta to‘lov)`, pdfMoney(item.amount));
  row(`Jami tushum (${money.payments} ta to‘lov)`, pdfMoney(money.income), { bold: true, color: COLORS.good });
  if (money.refunds > 0) row('Qaytarilgan pul', pdfMoney(money.refunds), { color: COLORS.bad });
  row('Xarajat', pdfMoney(money.expenses));

  heading('Darslar va davomat');
  if (lessons.scheduled === 0) note('Bu kunga dars rejalashtirilmagan.');
  else {
    row('O‘quvchi keldi', String(lessons.present));
    row('Kelmadi', String(lessons.absent));
    for (const item of lessons.byTeacher) {
      row(item.teacher, `${item.marked} / ${item.scheduled} dars belgilandi`, {
        color: item.missing.length > 0 ? COLORS.bad : COLORS.good,
        detail: item.missing.length > 0 ? `Belgilanmagan: ${item.missing.join('; ')}` : undefined,
      });
    }
  }

  heading('Sotuv');
  row('Yangi lidlar', String(sales.newLeads));
  row('Qo‘ng‘iroqlar', String(sales.calls));
  row('Qiziqdi', String(sales.interested));
  row('Sinov darsiga yozildi', String(sales.trials));
  row('Rad etdi', String(sales.lost));
  row('Lid o‘quvchi bo‘ldi', String(sales.won), { bold: true });

  heading('O‘quvchilar');
  row('Yangi qo‘shildi', String(students.created));
  row('Muzlatildi', String(students.frozenToday));
  row('Tashlab ketdi', String(students.leftToday));
  row('Hozir muzlatilgan', String(students.frozen));

  heading('Xodimlar qilgan ishlar');
  if (report.work.length === 0) note('CRM’da bu kuni ish yozilmagan.');
  for (const person of report.work) {
    need(44);
    doc.moveDown(0.4).font('Helvetica-Bold').fontSize(12).fillColor(COLORS.text).text(pdfText(person.person), MARGIN);
    for (const item of person.items) row(item.label, String(item.count));
  }

  doc.moveDown(1);
  note('Hisobot CRM tomonidan avtomatik tuzilgan. Maxfiylik uchun o‘quvchilarning ismi va telefoni ko‘rsatilmaydi.');
  doc.end();
  return done;
}
