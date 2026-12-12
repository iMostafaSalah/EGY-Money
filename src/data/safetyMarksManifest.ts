export type SafetyMarkCategory = 'structural' | 'print_quality' | 'color_fluorescent';

export interface SafetyMarkAsset {
  id: string;
  filename: string;
  label: string;
  category: SafetyMarkCategory;
  url: string;
}

export const safetyMarksManifest: SafetyMarkAsset[] = [
  // Structural & Polymer Layout References
  { id: 'marks_10_polymer_1', filename: 'marks of 10 LE Polymer.jpg', label: 'علامات أمان 10 جنيه بوليمر (1)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('marks of 10 LE Polymer.jpg') },
  { id: 'marks_10_polymer_2', filename: 'marks of 10 LE. Polymer.jpg', label: 'علامات أمان 10 جنيه بوليمر (2)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('marks of 10 LE. Polymer.jpg') },
  { id: 'printed_portrait', filename: 'printedportrait.png', label: 'البورتريه المطبوع (Intaglio)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('printedportrait.png') },
  { id: 'seethrough', filename: 'seethrough.jpg', label: 'التطابق الضوئي (See-through Register)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('seethrough.jpg') },
  { id: 'watermark', filename: 'watermark.png', label: 'العلامة المائية (Watermark)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('watermark.png') },
  { id: 'thread', filename: 'thread.jpg', label: 'شريط الأمان (Security Thread)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('thread.jpg') },
  { id: 'window_thread', filename: 'window thread.jpg', label: 'الشريط المتقطع (Windowed Thread)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('window thread.jpg') },
  { id: 'hmc', filename: 'HMC.jpg', label: 'العنصر المعدني المتغير (HMC)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('HMC.jpg') },
  { id: 'latent', filename: 'latent.jpg', label: 'الصورة الكامنة (Latent Image)', category: 'structural', url: '/universal_safety_marks/' + encodeURIComponent('latent.jpg') },

  // Print Quality & Anti-Copy Patterns
  { id: 'microprint', filename: 'microprint.jpg', label: 'الطباعة الدقيقة (Microprint)', category: 'print_quality', url: '/universal_safety_marks/' + encodeURIComponent('microprint.jpg') },
  { id: 'guilloche', filename: 'Guilloche.png', label: 'الزخرفة الهندسية (Guilloche)', category: 'print_quality', url: '/universal_safety_marks/' + encodeURIComponent('Guilloche.png') },
  { id: 'anti_scan', filename: 'anti_scan.jpg', label: 'نمط منع المسح الضوئي (Anti-Scan)', category: 'print_quality', url: '/universal_safety_marks/' + encodeURIComponent('anti_scan.jpg') },
  { id: 'circles', filename: 'circles.jpg', label: 'حلقات يوريون (EURion Constellation)', category: 'print_quality', url: '/universal_safety_marks/' + encodeURIComponent('circles.jpg') },

  // Color-Shifting & Fluorescent Elements
  { id: 'spark_1', filename: 'Spark.jpg', label: 'الحبر المتغير بصريًا (SPARK / OVI)', category: 'color_fluorescent', url: '/universal_safety_marks/' + encodeURIComponent('Spark.jpg') },
  { id: 'spark_2', filename: 'spark.png', label: 'تدرج SPARK الحركي', category: 'color_fluorescent', url: '/universal_safety_marks/' + encodeURIComponent('spark.png') },
  { id: 'fibers', filename: 'fibers.png', label: 'الألياف الأمنية الملونة (Security Fibers)', category: 'color_fluorescent', url: '/universal_safety_marks/' + encodeURIComponent('fibers.png') },
  { id: 'under_uv', filename: 'under UV.png', label: 'الاستجابة للأشعة فوق البنفسجية (UV)', category: 'color_fluorescent', url: '/universal_safety_marks/' + encodeURIComponent('under UV.png') },
];
