import { createFileRoute } from '@tanstack/react-router';
import { ForensicLab } from '@/components/forensics/ForensicLab';
import { routeHead } from '@/components/forensics/shared';
export const Route = createFileRoute('/')({ head:()=>routeHead('المختبر الجنائي','تحليل بصري محلي للعملات المصرية مع حفظ بصمة الدليل وفحص يدوي ونتائج إرشادية مسؤولة.'), component:ForensicLab });
