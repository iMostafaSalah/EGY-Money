export type Substrate = 'paper' | 'polymer';
export interface SecurityZone { id: string; label: string; x: number; y: number; w: number; h: number; note: string }
export interface Banknote { id: string; value: number; substrate: Substrate; width: number; height: number; obverse: string; reverse: string; color: string; zones: SecurityZone[] }
const zones: SecurityZone[] = [
  { id: 'watermark', label: 'العلامة المائية', x: .06, y: .22, w: .19, h: .55, note: 'افحص أمام الضوء. موضع إرشادي يختلف باختلاف الإصدار.' },
  { id: 'thread', label: 'شريط الأمان', x: .34, y: .08, w: .045, h: .83, note: 'يظهر كخط متصل أمام الضوء؛ لا يُحسم من صورة أمامية.' },
  { id: 'print', label: 'الطباعة البارزة', x: .44, y: .2, w: .43, h: .55, note: 'يجب تحسس البروز يدويًا؛ خريطة الحواف ليست قياسًا للملمس.' },
  { id: 'value', label: 'رقم الفئة', x: .84, y: .71, w: .12, h: .2, note: 'قارن الرقم والتفاصيل بمرجع الإصدار، وافحص عند الإمالة إن توفرت الخاصية.' },
];
const polymerZones: SecurityZone[] = [
  { id: 'window', label: 'النافذة الشفافة', x: .08, y: .15, w: .23, h: .7, note: 'افحص الشفافية من الوجهين أمام الضوء، دون علامة مائية ورقية.' },
  { id: 'print', label: 'تفاصيل الطباعة', x: .42, y: .2, w: .4, h: .57, note: 'قارن التفاصيل الدقيقة بالمرجع؛ الإحداثيات إرشادية وليست قالبًا جنائيًا.' },
  { id: 'value', label: 'الرقم المتغير بصريًا', x: .05, y: .73, w: .13, h: .2, note: 'افحص اللون عند الإمالة؛ صورة ثابتة لا تثبت تغير اللون.' },
];
export const banknotes: Banknote[] = [
  { id: '5-paper', value: 5, substrate: 'paper', width: 145, height: 70, obverse: 'مسجد أحمد بن طولون', reverse: 'مشاهد الحياة المصرية القديمة', color: '#779581', zones },
  { id: '10-paper', value: 10, substrate: 'paper', width: 150, height: 70, obverse: 'مسجد الرفاعي', reverse: 'تمثال الملك خفرع', color: '#b1867c', zones },
  { id: '10-polymer', value: 10, substrate: 'polymer', width: 132, height: 69, obverse: 'مسجد الفتاح العليم', reverse: 'مكتبة الإسكندرية وحَتشبسوت', color: '#b99568', zones: polymerZones },
  { id: '20-paper', value: 20, substrate: 'paper', width: 155, height: 70, obverse: 'مسجد محمد علي', reverse: 'رمسيس الثاني والعجلة الحربية', color: '#8e9570', zones },
  { id: '20-polymer', value: 20, substrate: 'polymer', width: 137, height: 69, obverse: 'مسجد محمد علي', reverse: 'كليوباترا ورمسيس الثاني والأهرامات', color: '#64a293', zones: polymerZones },
  { id: '50-paper', value: 50, substrate: 'paper', width: 160, height: 70, obverse: 'مسجد أبو حريبة', reverse: 'معبد إدفو ومركب فرعوني', color: '#9b797a', zones },
  { id: '100-paper', value: 100, substrate: 'paper', width: 165, height: 70, obverse: 'مسجد السلطان حسن', reverse: 'أبو الهول', color: '#9386ad', zones },
  { id: '200-paper', value: 200, substrate: 'paper', width: 165, height: 72, obverse: 'مسجد قاني باي الرماح', reverse: 'تمثال الكاتب المصري', color: '#9c9b65', zones },
];
export interface GovernorTerm {
  name: string;
  period: string;
  startYear: number;
  endYear: number | null;
}
export const governors: GovernorTerm[] = [
  { name: 'إسماعيل حسن', period: '1993–2001', startYear: 1993, endYear: 2001 },
  { name: 'محمود أبو العيون', period: '2001–2003', startYear: 2001, endYear: 2003 },
  { name: 'فاروق العقدة', period: '2003–2013', startYear: 2003, endYear: 2013 },
  { name: 'هشام رامز', period: '2013–2015', startYear: 2013, endYear: 2015 },
  { name: 'طارق عامر', period: '2015–2022', startYear: 2015, endYear: 2022 },
  { name: 'حسن عبد الله', period: 'منذ 2022', startYear: 2022, endYear: null },
];
export function checkChronologicalConsistency(
  issueYear: number | null | undefined,
  governorName: string | null | undefined,
): { checked: boolean; consistent: boolean; note: string } {
  if (!issueYear || !governorName) {
    return { checked: false, consistent: true, note: 'أدخل سنة الإصدار واسم المحافظ للتحقق من التوافق الزمني.' };
  }
  const governor = governors.find((g) => g.name === governorName);
  if (!governor) {
    return { checked: false, consistent: true, note: 'اسم المحافظ غير مدرج في القائمة المرجعية.' };
  }
  const afterEnd = governor.endYear !== null && issueYear > governor.endYear;
  if (issueYear < governor.startYear || afterEnd) {
    return {
      checked: true,
      consistent: false,
      note: `تعارض زمني (Anachronism): سنة الإصدار ${issueYear} خارج فترة المحافظ ${governor.name} (${governor.period}).`,
    };
  }
  return {
    checked: true,
    consistent: true,
    note: `توافق زمني سليم: سنة ${issueYear} تقع ضمن فترة المحافظ ${governor.name} (${governor.period}).`,
  };
}
export const unofficialDenominations = [500, 1000];
export const referenceSources = [
  { label: 'البنك المركزي — المحافظون السابقون', url: 'https://www.cbe.org.eg/en/about-cbe/former-governors' },
  { label: 'البنك المركزي المصري — الفئات المتداولة', url: 'https://www.cbe.org.eg/en/banknote/printing-house/current-denominations' },
  { label: 'مرجع 10 جنيهات بوليمر', url: 'https://en.numista.com/332533' },
  { label: 'مرجع 20 جنيهًا بوليمر', url: 'https://en.numista.com/332536' },
];
