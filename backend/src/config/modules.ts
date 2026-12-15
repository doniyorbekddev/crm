/**
 * Yoqib-o'chiriladigan modullar (CRM 5.0, 5-bosqich). O'chirilgan modul menyudan yashiriladi va sahifasi
 * "modul o'chirilgan" deb ko'rinadi — ma'lumot o'chmaydi, ruxsatlar o'zgarmaydi, qayta yoqilsa hammasi joyida.
 * Asosiy jarayonlar (lid, o'quvchi, guruh, davomat, to'lov, qarz, maosh, vazifalar) bu ro'yxatda yo'q — ularni o'chirib bo'lmaydi.
 */
export const MODULES = [
  { key: 'homework', label: 'Uy vazifasi', description: 'Uy vazifalari va topshiriqlar' },
  { key: 'exams', label: 'Imtihonlar', description: 'Imtihonlar va savollar bazasi' },
  { key: 'gamification', label: 'Reyting', description: 'O‘quvchilar ballari va reytingi' },
  { key: 'targets', label: 'Sotuv rejalari', description: 'Menejerlar uchun oylik reja' },
  { key: 'referrals', label: 'Takliflar', description: 'Do‘st olib kelganga bonus' },
  { key: 'budget', label: 'Budjet', description: 'Moliya → Budjet: oylik reja va fakt' },
  { key: 'inventory', label: 'Ombor', description: 'Kitob, forma va boshqa mahsulotlar' },
  { key: 'feedback', label: 'Fikr-mulohaza', description: 'O‘quvchi va ota-ona fikrlari' },
  { key: 'complaints', label: 'Murojaatlar', description: 'Xodim va mijoz murojaatlari' },
  { key: 'knowledge', label: 'Bilimlar bazasi', description: 'Ichki qoidalar va yo‘riqnomalar' },
  { key: 'teamCalendar', label: 'Umumiy kalendar', description: 'Jamoa tadbirlari va ta’tillar' },
  { key: 'assets', label: 'Aktivlar', description: 'Kompyuter, proyektor va boshqa jihozlar' },
  { key: 'hiring', label: 'HR jarayonlari', description: 'Nomzodlar, ishga qabul va cheklistlar' },
  { key: 'performance', label: 'Baholash va rivojlanish', description: 'Xodimlarni baholash va rivojlanish rejasi' },
  { key: 'broadcasts', label: 'Ommaviy xabar', description: 'Telegram orqali ommaviy xabar' },
  { key: 'assistant', label: 'AI yordamchi', description: 'Savol-javob va AI tahlil' },
] as const;

export type ModuleKey = (typeof MODULES)[number]['key'];
export const MODULE_KEYS = MODULES.map((module) => module.key) as [ModuleKey, ...ModuleKey[]];
export const MODULES_SETTING_KEY = 'modules.disabled';
