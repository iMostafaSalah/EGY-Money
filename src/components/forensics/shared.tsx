import { Link, useRouterState } from '@tanstack/react-router';
import { useState, useEffect, useRef, createContext, useContext, type ReactNode } from 'react';
import { ShieldCheck, ScanLine, BookOpen, AudioLines, Workflow, Contrast, Type, Volume2, ArrowUpLeft, Sparkles, Sun, Moon } from 'lucide-react';
export type VoicePersonaId = 'salma' | 'shakir' | 'hoda' | 'auto';
export interface VoicePersona {
 id: VoicePersonaId;
 label: string;
 pollyVoice: 'Zeina' | 'Zayd' | 'Hala' | null;
 pitch: number;
 rateMultiplier: number;
 genderHint: 'female' | 'male' | 'any';
}
export const VOICE_PERSONAS: VoicePersona[] = [
 { id: 'salma', label: 'زينة / سلمى — صوت نسائي عربي واضح', pollyVoice: 'Zeina', pitch: 1.08, rateMultiplier: 0.98, genderHint: 'female' },
 { id: 'shakir', label: 'زيد / شاكر — صوت رجالي عربي رسمي', pollyVoice: 'Zayd', pitch: 0.85, rateMultiplier: 0.98, genderHint: 'male' },
 { id: 'hoda', label: 'هالة / هدى — صوت نسائي هادئ ومفصّل', pollyVoice: 'Hala', pitch: 1.02, rateMultiplier: 0.88, genderHint: 'female' },
 { id: 'auto', label: 'صوت المتصفح التلقائي (Offline)', pollyVoice: null, pitch: 1.0, rateMultiplier: 1.0, genderHint: 'any' },
];
export interface VoiceOption {
 name: string;
 lang: string;
 label: string;
}

interface AccessibilityContextValue {
 speak: (text: string, personaOverride?: VoicePersonaId) => void;
 stopSpeech: () => void;
 available: boolean;
 arabicVoices: VoiceOption[];
 selectedVoiceName: string;
 setSelectedVoiceName: (name: string) => void;
 selectedPersona: VoicePersonaId;
 setSelectedPersona: (id: VoicePersonaId) => void;
 speechRate: number;
 setSpeechRate: (rate: number) => void;
}

const AccessibilityContext = createContext<AccessibilityContextValue>({
 speak: () => {},
 stopSpeech: () => {},
 available: false,
 arabicVoices: [],
 selectedVoiceName: '',
 setSelectedVoiceName: () => {},
 selectedPersona: 'salma',
 setSelectedPersona: () => {},
 speechRate: 0.9,
 setSpeechRate: () => {},
});
export function useVoice() { return useContext(AccessibilityContext); }

export function splitSpeechChunks(text: string, maxLen = 180): string[] {
 const clean = text.replace(/\s+/g, ' ').trim();
 if (!clean) return [];
 if (clean.length <= maxLen) return [clean];
 const chunks: string[] = [];
 let rest = clean;
 while (rest.length > maxLen) {
  let cut = rest.lastIndexOf('.', maxLen);
  if (cut < 40) cut = rest.lastIndexOf('،', maxLen);
  if (cut < 40) cut = rest.lastIndexOf(' ', maxLen);
  if (cut < 20) cut = maxLen;
  chunks.push(rest.slice(0, cut + 1).trim());
  rest = rest.slice(cut + 1).trim();
 }
 if (rest) chunks.push(rest);
 return chunks;
}

export function pickBestArabicVoice(
 voices: SpeechSynthesisVoice[],
 preferredName?: string,
 genderHint: 'female' | 'male' | 'any' = 'any',
): SpeechSynthesisVoice | undefined {
 if (preferredName) {
  const match = voices.find(v => v.name === preferredName);
  if (match) return match;
 }
 const arabic = voices.filter(v => v.lang.toLowerCase().startsWith('ar'));
 if (!arabic.length) return undefined;
 const scoreVoice = (v: SpeechSynthesisVoice) => {
  const n = v.name.toLowerCase();
  const l = v.lang.toLowerCase();
  let s = 0;
  if (n.includes('neural') || n.includes('natural') || n.includes('online') || n.includes('salma') || n.includes('shakir') || n.includes('hoda') || n.includes('google')) s += 50;
  if (genderHint === 'female' && (n.includes('salma') || n.includes('hoda') || n.includes('laila') || n.includes('female') || n.includes('amina') || n.includes('zariyah'))) s += 25;
  if (genderHint === 'male' && (n.includes('shakir') || n.includes('tarik') || n.includes('naayf') || n.includes('male') || n.includes('hamed'))) s += 25;
  if (l === 'ar-eg') s += 30;
  else if (l === 'ar-sa') s += 20;
  else s += 10;
  if (!v.localService) s += 10;
  return s;
 };
 return [...arabic].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

function playConfirmationChime() {
 try {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(523.25, now);
  osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.08);
  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.15);
  osc.onended = () => { void ctx.close().catch(() => {}); };
 } catch { /* Ignore Web Audio restrictions */ }
}
export function BrandMark({small=false}:{small?:boolean}) { return <div className={`brand-mark ${small?'small':''}`}><svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 4 42 11v13c0 10-11 17-18 21C17 41 6 34 6 24V11L24 4Z" stroke="currentColor" strokeWidth="1.7"/><path d="m14 29 10-15 10 15H14Z" stroke="currentColor" strokeWidth="1.7"/><path d="m24 14 3 15m-10-5h14M18 34h12" stroke="currentColor" strokeWidth="1.2"/><circle cx="24" cy="8" r="1" fill="currentColor"/></svg></div>; }
const nav = [{to:'/',label:'المختبر الجنائي',en:'Forensic Lab',icon:ScanLine},{to:'/catalog',label:'دليل العملات المصرية',en:'Currency Catalog',icon:BookOpen},{to:'/audio',label:'مساعد ضعاف البصر',en:'Audio Assistant',icon:AudioLines},{to:'/methodology',label:'المنهجية والتوعية',en:'Methodology',icon:Workflow}] as const;
export function AppFrame({children}:{children:ReactNode}) {
 const [contrast,setContrast]=useState(false),[large,setLarge]=useState(false),[theme,setTheme]=useState<'dark'|'light'>('dark'),[available,setAvailable]=useState(false),[voiceNote,setVoiceNote]=useState(''),[arabicVoices,setArabicVoices]=useState<VoiceOption[]>([]),[selectedVoiceName,setSelectedVoiceName]=useState(''),[selectedPersona,setSelectedPersona]=useState<VoicePersonaId>('salma'),[speechRate,setSpeechRate]=useState(0.9);
 const ttsAudioRef=useRef<HTMLAudioElement|null>(null),ttsRunRef=useRef(0),speakTimerRef=useRef<number|null>(null);
 const path=useRouterState({select:s=>s.location.pathname});
 useEffect(()=>{
  const hasSpeech='speechSynthesis' in window || typeof Audio !== 'undefined';
  setAvailable(hasSpeech);
  try{
   const saved=window.localStorage.getItem('egp-forensic-theme');
   if(saved==='light'||saved==='dark')setTheme(saved);
   const savedVoice=window.localStorage.getItem('egp-forensic-voice');
   if(savedVoice)setSelectedVoiceName(savedVoice);
   const savedPersona=window.localStorage.getItem('egp-forensic-persona') as VoicePersonaId|null;
   if(savedPersona&&VOICE_PERSONAS.some(p=>p.id===savedPersona))setSelectedPersona(savedPersona);
   const savedRate=Number(window.localStorage.getItem('egp-forensic-rate'));
   if(savedRate>=0.5&&savedRate<=1.5)setSpeechRate(savedRate);
  }catch{/* Ignore storage restrictions */}
  if(!('speechSynthesis' in window))return;
  const syncVoices=()=>{
   const all=window.speechSynthesis.getVoices();
   const ar=all.filter(v=>v.lang.toLowerCase().startsWith('ar')).map(v=>({name:v.name,lang:v.lang,label:`${v.name} (${v.lang})`}));
   setArabicVoices(ar);
  };
  syncVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged',syncVoices);
  return()=>{window.speechSynthesis.removeEventListener?.('voiceschanged',syncVoices);stopSpeech();};
 },[]);
 useEffect(()=>{
  try{if(selectedVoiceName)window.localStorage.setItem('egp-forensic-voice',selectedVoiceName);}catch{/* Ignore storage restrictions */}
 },[selectedVoiceName]);
 useEffect(()=>{
  try{window.localStorage.setItem('egp-forensic-persona',selectedPersona);}catch{/* Ignore storage restrictions */}
 },[selectedPersona]);
 useEffect(()=>{
  try{window.localStorage.setItem('egp-forensic-rate',String(speechRate));}catch{/* Ignore storage restrictions */}
 },[speechRate]);
 useEffect(()=>{
  document.documentElement.dataset['theme']=theme;
  try{window.localStorage.setItem('egp-forensic-theme',theme);}catch{/* Ignore storage restrictions */}
 },[theme]);
 function toggleTheme(){setTheme(t=>t==='dark'?'light':'dark');}
 function stopSpeech(){
  ttsRunRef.current++;
  if(speakTimerRef.current!==null){window.clearTimeout(speakTimerRef.current);speakTimerRef.current=null;}
  if(ttsAudioRef.current){ttsAudioRef.current.pause();ttsAudioRef.current=null;}
  if(typeof window!=='undefined'&&'speechSynthesis' in window){window.speechSynthesis.cancel();}
 }
 function speakViaSpeechSynthesis(text:string,persona:VoicePersona,effectiveRate:number,runId:number,onFail?:()=>void){
  if(typeof window==='undefined'||!('speechSynthesis' in window)){onFail?.();return;}
  const voices=window.speechSynthesis.getVoices();
  const arabicVoice=pickBestArabicVoice(voices,selectedVoiceName,persona.genderHint);
  const fallbackVoice=arabicVoice??voices[0];
  if(!fallbackVoice&&!arabicVoice){onFail?.();return;}
  speakTimerRef.current=window.setTimeout(()=>{
   if(ttsRunRef.current!==runId)return;
   const u=new SpeechSynthesisUtterance(text);
   u.lang='ar-EG';
   u.rate=effectiveRate;
   u.pitch=persona.pitch;
   if(fallbackVoice)u.voice=fallbackVoice;
   let started=false;
   u.onstart=()=>{started=true;};
   u.onerror=()=>{if(ttsRunRef.current===runId&&!started)onFail?.();};
   window.speechSynthesis.resume?.();
   window.speechSynthesis.speak(u);
   setVoiceNote('بدأت القراءة الصوتية.');
  },45);
 }
 function playPollyTts(text:string,pollyVoice:'Zeina'|'Zayd'|'Hala',effectiveRate:number,runId:number,onFail:()=>void){
  const chunks=splitSpeechChunks(text,180);
  if(!chunks.length||typeof Audio==='undefined'){onFail();return;}
  let idx=0;
  const playNext=()=>{
   if(ttsRunRef.current!==runId||idx>=chunks.length)return;
   const url=`/api/tts?voice=${pollyVoice}&text=${encodeURIComponent(chunks[idx++]!)}`;
   const audio=new Audio(url);
   audio.playbackRate=1.0;
   ttsAudioRef.current=audio;
   audio.onended=()=>{if(ttsRunRef.current===runId)playNext();};
   audio.onerror=()=>{if(ttsRunRef.current===runId)onFail();};
   void audio.play().catch(()=>{if(ttsRunRef.current===runId)onFail();});
  };
  playNext();
  setVoiceNote('بدأت القراءة الصوتية.');
 }
 function speak(text:string,personaOverride?:VoicePersonaId){
  stopSpeech();
  const runId=ttsRunRef.current;
  const persona=VOICE_PERSONAS.find(p=>p.id===(personaOverride??selectedPersona))??VOICE_PERSONAS[0]!;
  const effectiveRate=Math.min(1.5,Math.max(0.55,speechRate*persona.rateMultiplier));
  playConfirmationChime();
  const isOnline=typeof navigator==='undefined'||navigator.onLine!==false;
  if(persona.pollyVoice&&isOnline){
   playPollyTts(text,persona.pollyVoice,effectiveRate,runId,()=>{
    speakViaSpeechSynthesis(text,persona,effectiveRate,runId,()=>{
     setVoiceNote('تعذر تشغيل الصوت؛ تحقق من الاتصال أو إعدادات المتصفح.');
    });
   });
   return;
  }
  speakViaSpeechSynthesis(text,persona,effectiveRate,runId,()=>{
   setVoiceNote('القراءة الصوتية غير متاحة حالياً في هذا المتصفح.');
  });
 }
 return <AccessibilityContext.Provider value={{speak,stopSpeech,available,arabicVoices,selectedVoiceName,setSelectedVoiceName,selectedPersona,setSelectedPersona,speechRate,setSpeechRate}}><div className={`app-shell ${theme==='light'?'papyrus-theme':''} ${contrast?'high-contrast':''} ${large?'large-text':''}`} dir="rtl"><div className="utility"><div className="utility-inner"><span><span className="live-dot"/> تكنولوجيا مصرية. ثقة مبنية على الدليل.</span><div className="utility-controls"><button type="button" aria-pressed={theme==='light'} aria-label={theme==='dark'?'التبديل إلى الوضع النهاري':'التبديل إلى الوضع الليلي'} onClick={toggleTheme}>{theme==='dark'?<Sun size={14}/>:<Moon size={14}/>}{theme==='dark'?'الوضع النهاري':'الوضع الليلي'}</button><button type="button" aria-pressed={contrast} onClick={()=>setContrast(!contrast)}><Contrast size={14}/> تباين عالٍ</button><button type="button" aria-pressed={large} onClick={()=>setLarge(!large)}><Type size={15}/> تكبير النص</button><i/><button type="button" onClick={()=>speak('مرحبًا بك في محقق العملات المصرية. ارفع صورة واضحة لوجه الورقة النقدية ثم اضغط ابدأ الفحص. هذا فحص إرشادي ولا يثبت الأصالة.')}><Volume2 size={15}/> المساعد الصوتي</button></div></div></div>
 <header className="main-header"><Link to="/" className="brand"><BrandMark/><div><strong>مُحقق العملات المصرية</strong><span dir="ltr">EGP FORENSIC VERIFY <b>AI</b></span></div></Link><div className="header-right"><span className="outline-badge"><ShieldCheck size={14}/> فحص آمن • خصوصية كاملة</span><span className="version" dir="ltr">LAB v1.0</span></div></header>
 <main className="page-wrap"><div className="intro"><div className="eyebrow"><span/> الدقة تبدأ من التفاصيل <span/></div><h1>كل ورقة تحمل قصة.<em> تحقّق من دليلها.</em></h1><p>مختبرك الذكي لفحص العملات المصرية — تحليل بصري متقدم، معرفة موثوقة، وقرار مسؤول.</p><div className="intro-tags"><span><ScanLine size={13}/> تحليل محلي للصور</span><span><ShieldCheck size={13}/> لا نُصدر شهادة أصالة</span><span><Sparkles size={13}/> مُصمم للجميع</span></div></div>
 <nav className="main-nav" aria-label="التنقل الرئيسي">{nav.map(n=><Link key={n.to} to={n.to} className={path===n.to?'active':''}><n.icon size={20}/><div>{n.label}<small dir="ltr">{n.en}</small></div>{path===n.to&&<span className="tab-dot"/>}</Link>)}</nav>{children}</main>
 <footer className="footer"><div><BrandMark small/><span>مُحقق العملات المصرية <small>المعرفة أولًا. الدليل دائمًا.</small></span></div><p>أداة تعليمية إرشادية، ليست بديلًا عن فحص البنك المركزي أو الخبراء المعتمدين.</p><span dir="ltr">CRAFTED FOR EGYPT <span className="gold">✦</span></span></footer><div role="status" className="sr-only">{voiceNote}</div></div></AccessibilityContext.Provider>;
}
export function PanelTitle({icon:Icon,title,subtitle,children}:{icon:typeof ScanLine;title:string;subtitle:string;children?:ReactNode}){return <div className="panel-title"><div className="panel-title-main"><span className="title-icon"><Icon size={19}/></span><div><h2>{title}</h2><small>{subtitle}</small></div></div>{children}</div>;}
export function Limitations(){return <div className="limitations"><ShieldCheck size={23}/><div><h3>حدود الفحص: دليل بصري، وليس حكمًا نهائيًا</h3><p>الكاميرا العادية لا تكشف ملمس الطباعة البارزة، أو استجابة الأشعة فوق البنفسجية، أو الحبر تحت الأحمر والمغناطيسي. لا تتداول ورقة مشتبهًا بها، وراجع أقرب بنك لفحصها.</p></div><Link to="/methodology">اعرف المزيد <ArrowUpLeft size={16}/></Link></div>;}
export function SecuritySchematic({value=100,polymer=false,onZone}:{value?:number;polymer?:boolean;onZone?:(text:string)=>void}){return <svg className="note-schematic" viewBox="0 0 500 215" role="img" aria-label={`رسم توضيحي لفئة ${value} — ليس صورة عملة حقيقية`}><defs><pattern id={`wave-${value}-${polymer}`} width="14" height="14" patternUnits="userSpaceOnUse"><path d="M0 7Q7 0 14 7T28 7" fill="none" stroke="currentColor" strokeWidth=".35"/></pattern></defs><rect x="4" y="4" width="492" height="207" rx="6" fill="currentColor" opacity=".12"/><rect x="11" y="11" width="478" height="193" rx="3" fill={`url(#wave-${value}-${polymer})`} stroke="currentColor" strokeWidth=".8"/><text x="330" y="44" textAnchor="middle" fill="currentColor" fontSize="18" fontFamily="Amiri">البنك المركزي المصري</text><g stroke="currentColor" fill="none" strokeWidth="1"><path d="M200 161V112h204v49M246 112V93h112v19M275 93c0-44 54-44 54 0M211 110V55h8v55M211 55l4-15 4 15M385 110V55h8v55M385 55l4-15 4 15"/>{[220,250,280,310,340,370].map(x=><path key={x} d={`M${x} 160v-30q10-22 20 0v30`}/>)}{[35,45,55,65,75].map(r=><ellipse key={r} cx="96" cy="108" rx={r} ry={r*.9} strokeWidth=".5"/>)}</g><text x="450" y="184" fill="currentColor" fontSize="30" fontFamily="Amiri" textAnchor="middle">{value}</text><text x="45" y="184" fill="currentColor" fontSize="30" fontFamily="Amiri">{value}</text><text x="300" y="185" fill="currentColor" fontSize="14" textAnchor="middle">رسم تعليمي • NOT LEGAL TENDER</text><rect x="40" y="48" width="110" height="110" rx="5" className="schematic-zone" onClick={()=>onZone?.(polymer?'النافذة الشفافة: افحص أمام الضوء من الوجهين.':'العلامة المائية: تظهر أمام الضوء، وليس من صورة أمامية فقط.')} role={onZone?'button':undefined} tabIndex={onZone?0:undefined} aria-label={polymer?'النافذة الشفافة':'العلامة المائية'} onKeyDown={e=>{if(e.key==='Enter')onZone?.('افحص الخاصية أمام الضوء.');}}/></svg>;}
export function routeHead(title:string,description:string){return {meta:[{title:`${title} | مُحقق العملات المصرية`},{name:'description',content:description},{property:'og:title',content:`${title} | EGP Forensic Verify AI`},{property:'og:description',content:description},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]};}
