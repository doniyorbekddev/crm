/** Ism solishtirish: faqat harflar, kichik, x/h bir xil ("Xushnudbek" = "Hushnudbek") */
export function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '')
    .replace(/x/g, 'h');
}

/**
 * Haqiqiy odamlar soni. Har kurs uchun alohida o'quvchi kartasi ochiladi, shuning uchun ism-familiyasi bir xil,
 * lekin kursi boshqa kartalar — bitta odam. Bitta kursdagi ismdoshlar esa boshqa-boshqa odam hisoblanadi.
 * Telefon ishlatilmaydi: bir odamning kartalarida ko'pincha turlicha (o'ziniki va ota-onasiniki) yozilgan.
 */
export function countPeople(rows: ReadonlyArray<{ firstName: string; lastName: string; courseId: string }>): number {
  const byName = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const name = `${normalizeName(row.firstName)} ${normalizeName(row.lastName)}`;
    const courses = byName.get(name) ?? new Map<string, number>();
    courses.set(row.courseId, (courses.get(row.courseId) ?? 0) + 1);
    byName.set(name, courses);
  }
  let people = 0;
  for (const courses of byName.values()) people += Math.max(...courses.values());
  return people;
}
