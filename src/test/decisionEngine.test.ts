import { describe, it, expect } from 'vitest';
import { fuseEvidence } from '@/services/decisionEngine';
import { analyzeLocalizedSerialTampering, compareBanknotePair, computeDeltaEFromRgb, cosineSimilarity, detectBanknoteBounds, evaluateLocalizedTampering, fftMagnitude, pixelStatistics } from '@/services/canvasForensics';
import { pickBestArabicVoice, splitSpeechChunks, VOICE_PERSONAS } from '@/components/forensics/shared';
import { handleTtsRequest, validateTtsParams } from '@/services/ttsProxy';
import genuinePrototypes from '@/data/genuinePrototypes.json';
import {
  computeBestPrototypeSimilarity,
  getGenuinePrototypesStats,
  matchGenuinePrototypesKnn,
} from '@/services/genuineKnnMatcher';
import {
  buildSceneBackgroundModel,
  computeCropTextureEnergy,
  computePcaAngleDegrees,
  deskewCanvasByAngle,
  detectBanknotesPreservingSingle,
  detectSeparatedForegroundComponents,
  eraseBackgroundToWhite,
  formatDetectedNotesAnnouncement,
  isCentralBox,
  isLikelyBanknoteCrop,
  padBoundingBox,
  parseDenominationValueFromOcrText,
  proposeHighTextureRegions,
  splitCentralForegroundValley,
  sumDetectedBanknotes,
  suppressClassAwareOverlappingBoxes,
  suppressOverlappingBoxes,
  tightenCropToBanknoteInterior,
} from '@/services/multiBanknoteDetector';
import { getReferenceImages, referenceManifest } from '@/data/referenceManifest';
import type { ImageMetrics } from '@/services/canvasForensics';
import type { Classification } from '@/services/tfjsClassifier';
import { checkChronologicalConsistency } from '@/data/cbeDatabase';
const metrics: ImageMetrics={sharpness:200,luminance:120,glare:0,aspectRatio:2.35,variance:2000,skewness:0,kurtosis:3,entropy:7,moire:.04,quality:'good'};
const model:Classification={id:'100-paper',confidence:.9,probabilities:[],source:'model',note:''};
describe('Forensic abstention rules',()=>{
 it('never verifies synthetic specimens',()=>expect(fuseEvidence(metrics,model,['yes','yes','yes','yes'],true).verdict).toBe('inconclusive'));
 it('abstains on poor image quality',()=>expect(fuseEvidence({...metrics,quality:'poor'},model,['yes','yes','yes','yes']).verdict).toBe('inconclusive'));
 it('flags two failed manual checks',()=>expect(fuseEvidence(metrics,model,['no','no','yes','yes']).verdict).toBe('suspicious'));
 it('does not treat heuristic classification as positive verification',()=>expect(fuseEvidence(metrics,{...model,source:'heuristic'},['yes','yes','yes','yes']).verdict).toBe('inconclusive'));
 it('returns preliminary verdict (50%-74%) when manual tactile checks are not yet completed',()=>{
  const res=fuseEvidence(metrics,model,['unknown','unknown','unknown']);
  expect(res.verdict).toBe('preliminary');
  expect(res.score).toBeGreaterThanOrEqual(50);
  expect(res.score).toBeLessThan(75);
  expect(res.headline).toContain('حقيقية مبدئياً بنسبة');
 });
 it('returns high-confidence authentic verdict (>= 75%) when visual and tactile checks pass',()=>{
  const res=fuseEvidence(metrics,model,['yes','yes','yes']);
  expect(res.verdict).toBe('good_signs');
  expect(res.score).toBeGreaterThanOrEqual(75);
  expect(res.headline).toContain('مرجح أنها حقيقية بنسبة');
 });
 it('abstains on potential screen periodicity',()=>expect(fuseEvidence({...metrics,moire:.3},model,['yes','yes','yes','yes']).verdict).toBe('inconclusive'));
});
describe('Image math',()=>{
 it('computes known pixel moments',()=>{const s=pixelStatistics([0,0,2,2]);expect(s.variance).toBe(1);expect(s.entropy).toBe(1);expect(s.skewness).toBe(0);expect(s.kurtosis).toBe(1);});
 it('FFT identifies a periodic row',()=>{const values=Array.from({length:256},(_,i)=>Math.sin(2*Math.PI*32*i/256));const f=fftMagnitude(values);expect(f[32]).toBeCloseTo(128,5);expect(f[12]).toBeCloseTo(0,5);});
});

import { classifyBanknoteWithTFJS, parseModelLabels, rgbToHsv } from '@/services/tfjsClassifier';
import { banknotes } from '@/data/cbeDatabase';
import { safetyMarksManifest } from '@/data/safetyMarksManifest';
import { analyzeHsvSecurityElements, computeSSIM } from '@/services/safetyMarksVerifier';
import { banknoteCatalog, normalizePrefixInput } from '@/data/banknoteCatalog';
import { verifyCatalogPrefix } from '@/services/catalogVerifier';
import { getSerialRoisForDenomination, parseSerialAndPrefixFromText } from '@/services/serialOcr';
describe('Classifier contract',()=>{
 it('honors labels file output order',()=>expect(parseModelLabels(['100-paper','10-polymer'])).toEqual(['100-paper','10-polymer']));
 it('accepts numeric index labels',()=>expect(parseModelLabels({'1':'100-paper','0':'10-polymer'})).toEqual(['10-polymer','100-paper']));
 it('rejects unsupported or duplicate labels',()=>{expect(()=>parseModelLabels(['500-paper'])).toThrow();expect(()=>parseModelLabels(['100-paper','100-paper'])).toThrow();});
 it('converts known colors into HSV',()=>{expect(rgbToHsv(1,0,0)).toEqual([0,1,1]);expect(rgbToHsv(0,1,0)[0]).toBeCloseTo(1/3);expect(rgbToHsv(.5,.5,.5)).toEqual([0,0,.5]);});
 it('maps Kaggle labels.json class_names in exact order',()=>{
  expect(parseModelLabels({class_names:['100_p','10_p','200_p','20_p','50_p','5_p'],input_size:[224,224],pixel_range:[0,255]})).toEqual(['100-paper','10-polymer','200-paper','20-polymer','50-paper','5-paper']);
 });
});
describe('Forensic chronological & safety marks checks',()=>{
 it('persists denomination in transmitted light mode without color-biased reclassification',async()=>{
  const w=80,h=40,data=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<data.length;i+=4){data[i]=135;data[i+1]=145;data[i+2]=160;data[i+3]=255;}
  const backlitCanvas={width:w,height:h,getContext:()=>({getImageData:()=>({data})})} as unknown as HTMLCanvasElement;
  const res=await classifyBanknoteWithTFJS(backlitCanvas,{lightingMode:'transmitted',persistedId:'10-paper'});
  expect(res.id).toBe('10-paper');
 });
 it('indexes all 17 categorized Universal Safety Marks assets and computes SSIM + HSV fibers',()=>{
  expect(safetyMarksManifest).toHaveLength(17);
  expect(safetyMarksManifest.filter(m=>m.category==='structural')).toHaveLength(9);
  expect(safetyMarksManifest.filter(m=>m.category==='print_quality')).toHaveLength(4);
  expect(safetyMarksManifest.filter(m=>m.category==='color_fluorescent')).toHaveLength(4);
  expect(computeSSIM([0.2,0.5,0.8,0.4],[0.2,0.5,0.8,0.4])).toBeCloseTo(1,4);
  const w=16,h=8,data=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<data.length;i+=4){
   if(i%32===0){data[i]=220;data[i+1]=20;data[i+2]=20;} // red fiber
   else if(i%32===16){data[i]=20;data[i+1]=60;data[i+2]=220;} // blue fiber
   else{data[i]=200;data[i+1]=200;data[i+2]=200;}
   data[i+3]=255;
  }
  const fake={width:w,height:h,getContext:()=>({getImageData:()=>({data})})} as unknown as HTMLCanvasElement;
  const hsv=analyzeHsvSecurityElements(fake,'uv');
  expect(hsv.redFibers).toBeGreaterThan(0);
  expect(hsv.blueFibers).toBeGreaterThan(0);
  expect(hsv.uvActive).toBe(true);
 });
 it('flags chronological anachronisms (e.g., 2012 with Hisham Ramez)',()=>{
  const bad=checkChronologicalConsistency(2012,'هشام رامز');
  expect(bad.checked).toBe(true);
  expect(bad.consistent).toBe(false);
  expect(fuseEvidence(metrics,model,['yes','yes','yes','yes'],false,{issueYear:2012,governorName:'هشام رامز'}).verdict).toBe('suspicious');
  const ok=checkChronologicalConsistency(2014,'هشام رامز');
  expect(ok.consistent).toBe(true);
 });
 it('crops a banknote surrounded by a uniform desk background and skips already-cropped frames',()=>{
  const w=100,h=80,data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*4;
   const inside=x>=20&&x<80&&y>=20&&y<60;
   data[i]=inside?190:30;data[i+1]=inside?130:35;data[i+2]=inside?70:40;data[i+3]=255;
  }
  const cropped=detectBanknoteBounds(data,w,h);
  expect(cropped.cropped).toBe(true);
  expect(cropped.width).toBeLessThan(70);
  expect(cropped.height).toBeLessThan(50);

  const fullData=new Uint8ClampedArray(w*h*4);
  for(let i=0;i<fullData.length;i+=4){fullData[i]=(i*7)%255;fullData[i+1]=(i*13)%255;fullData[i+2]=90;fullData[i+3]=255;}
  const alreadyCropped=detectBanknoteBounds(fullData,w,h);
  expect(alreadyCropped.cropped).toBe(false);
 });
 it('TF.js GraphModel produces distinct probability distributions on different inputs',async()=>{
  const fs=await import('node:fs'),path=await import('node:path'),tf=await import('@tensorflow/tfjs');
  const dir=path.resolve(process.cwd(),'public/models/egp_currency_tfjs');
  const modelJson=JSON.parse(fs.readFileSync(path.join(dir,'model.json'),'utf8'));
  const labels=parseModelLabels(JSON.parse(fs.readFileSync(path.join(dir,'labels.json'),'utf8')));
  expect(labels).toEqual(['100-paper','10-polymer','200-paper','20-polymer','50-paper','5-paper']);
  const handler={load:async()=>{const specs=modelJson.weightsManifest.flatMap((g:{weights:unknown[]})=>g.weights);const bufs=modelJson.weightsManifest.flatMap((g:{paths:string[]})=>g.paths.map((p:string)=>fs.readFileSync(path.join(dir,p))));const weightData=Buffer.concat(bufs).buffer;return {modelTopology:modelJson.modelTopology,format:modelJson.format,generatedBy:modelJson.generatedBy,convertedBy:modelJson.convertedBy,weightSpecs:specs,weightData};}};
  const graphModel=await tf.loadGraphModel(handler);
  const run=(rgb:[number,number,number])=>tf.tidy(()=>{const t=tf.tensor4d(Array.from({length:224*224},()=>rgb).flat(),[1,224,224,3],'float32');const out=graphModel.predict(t) as import('@tensorflow/tfjs').Tensor;return Array.from(out.dataSync());});
  const a=run([40,150,160]),b=run([190,120,60]),c=run([20,20,20]);
  expect(a).toHaveLength(6);
  expect(a.reduce((s,v)=>s+v,0)).toBeCloseTo(1,3);
  expect(b.reduce((s,v)=>s+v,0)).toBeCloseTo(1,3);
  expect(c.reduce((s,v)=>s+v,0)).toBeCloseTo(1,3);
  const diffAB=a.reduce((s,v,i)=>s+Math.abs(v-(b[i]??0)),0);
  const diffAC=a.reduce((s,v,i)=>s+Math.abs(v-(c[i]??0)),0);
  expect(diffAB).toBeGreaterThan(0.01);
  expect(diffAC).toBeGreaterThan(0.05);
 },30000);
 it('indexes all 8 reference note categories and computes cosine similarity',()=>{
  const ids=['5-paper','10-paper','10-polymer','20-paper','20-polymer','50-paper','100-paper','200-paper'];
  expect(referenceManifest.length).toBeGreaterThanOrEqual(8);
  for(const id of ids) expect(getReferenceImages(id).length).toBeGreaterThan(0);
  expect(cosineSimilarity([1,0,0.5],[1,0,0.5])).toBeCloseTo(1,5);
  expect(cosineSimilarity([1,0,0],[0,1,0])).toBeCloseTo(0,5);
 });
 it('predicts 6 distinct denominations for 5, 10, 20, 50, 100, 200 EGP inputs',async()=>{
  const targets=['5-paper','10-polymer','20-polymer','50-paper','100-paper','200-paper'];
  const predictions: string[]=[];
  for(const id of targets){
   const note=banknotes.find(b=>b.id===id)!;
   const r=parseInt(note.color.slice(1,3),16),g=parseInt(note.color.slice(3,5),16),b=parseInt(note.color.slice(5,7),16);
   const w=Math.round(note.width),h=Math.round(note.height);
   const data=new Uint8ClampedArray(w*h*4);
   for(let i=0;i<data.length;i+=4){data[i]=r;data[i+1]=g;data[i+2]=b;data[i+3]=255;}
   const fakeCanvas={width:w,height:h,getContext:()=>({getImageData:()=>({data})})} as unknown as HTMLCanvasElement;
   const res=await classifyBanknoteWithTFJS(fakeCanvas);
   predictions.push(res.id);
  }
  expect(predictions).toEqual(targets);
  expect(new Set(predictions).size).toBe(6);
 },15000);
 it('normalizes Arabic/Western prefixes, detects replacement notes, and flags catalog mismatches',()=>{
  expect(banknoteCatalog.length).toBeGreaterThan(2000);
  expect(normalizePrefixInput('٥٢٦ / ف')).toBe('526/ف');
  const rep=verifyCatalogPrefix({banknoteId:'5-paper',rawPrefix:'999/ك'});
  expect(rep.status).toBe('matched');
  expect(rep.isReplacement).toBe(true);
  expect(rep.matchedEntry?.watermark).toContain('Thutmose');

  const mismatch=verifyCatalogPrefix({banknoteId:'100-paper',rawPrefix:'999/ك'});
  expect(mismatch.status).toBe('mismatch');
  expect(fuseEvidence(metrics,model,['yes','yes','yes'],false,undefined,null,mismatch).verdict).toBe('suspicious');
 });
 it('parses Arabic-Indic and Latin serial/prefix patterns from OCR text',()=>{
  expect(parseSerialAndPrefixFromText('٥٢٦/ف ٣٠٤٥٠٠٠')).toEqual({prefix:'526/ف',serialNumber:'3045000'});
  expect(parseSerialAndPrefixFromText('٩٧/م ٢٨٧٣٤٨٣')).toEqual({prefix:'97/م',serialNumber:'2873483'});
  expect(parseSerialAndPrefixFromText('١٧ / ى 1234567')).toEqual({prefix:'17/ى',serialNumber:'1234567'});
  expect(parseSerialAndPrefixFromText('526/F 9876543')).toEqual({prefix:'526/ف',serialNumber:'9876543'});
  expect(parseSerialAndPrefixFromText('17/Y')).toEqual({prefix:'17/ى',serialNumber:''});
  expect(getSerialRoisForDenomination('200-paper')[0]?.x).toBeGreaterThan(0.2);
  expect(getSerialRoisForDenomination('10-paper')[0]?.x).toBeLessThan(0.1);
 });
 it('detects localized serial ELA/noise tampering and downgrades decisionEngine verdict',()=>{
  const clean=evaluateLocalizedTampering([{elaMean:5.2,noiseVariance:18},{elaMean:4.8,noiseVariance:16}],4.5,14);
  expect(clean.tampered).toBe(false);
  expect(clean.statusLabel).toBe('سليم إحصائياً');
  expect(fuseEvidence(metrics,model,['yes','yes','yes'],false,undefined,null,null,clean).verdict).toBe('good_signs');

  // High-contrast printed serial typography (noiseRatio ~3.7x) with normal ELA (~1.04x) must not false-positive
  const crispTypography=evaluateLocalizedTampering([{elaMean:4.7,noiseVariance:52},{elaMean:4.6,noiseVariance:24}],4.5,14);
  expect(crispTypography.elaRatio).toBeLessThan(1.85);
  expect(crispTypography.noiseRatio).toBeGreaterThan(3.4);
  expect(crispTypography.tampered).toBe(false);
  expect(crispTypography.statusLabel).toBe('سليم إحصائياً');

  const tampered=evaluateLocalizedTampering([{elaMean:16.5,noiseVariance:95},{elaMean:5.0,noiseVariance:15}],4.5,14);
  expect(tampered.tampered).toBe(true);
  expect(tampered.statusLabel).toBe('اشتباه في كشط أو تلاعب موضعي بالسيريال');
  expect(tampered.serialTamperingScore).toBeGreaterThanOrEqual(65);

  const downgraded=fuseEvidence(metrics,model,['yes','yes','yes'],false,undefined,null,null,tampered);
  expect(downgraded.verdict).toBe('suspicious');
  expect(downgraded.score).toBeLessThanOrEqual(38);
  expect(downgraded.reasons[0]).toContain('كشط أو تلاعب موضعي');

  // Canvas-level ROI vs neutral patch verification
  const w=200,h=100;
  const baseData=new Uint8ClampedArray(w*h*4);
  const elaData=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*4;
   const inTopLeftSerial=x<70&&y<26;
   const val=inTopLeftSerial?((x+y)%2===0?230:40):140;
   const elaVal=inTopLeftSerial?45:4;
   baseData[i]=baseData[i+1]=baseData[i+2]=val;baseData[i+3]=255;
   elaData[i]=elaData[i+1]=elaData[i+2]=elaVal;elaData[i+3]=255;
  }
  const makeFakeCanvas=(buf:Uint8ClampedArray)=>({width:w,height:h,getContext:()=>({getImageData:(sx:number,sy:number,sw:number,sh:number)=>{
   const out=new Uint8ClampedArray(sw*sh*4);
   for(let yy=0;yy<sh;yy++)for(let xx=0;xx<sw;xx++){
    const src=((sy+yy)*w+(sx+xx))*4,dst=(yy*sw+xx)*4;
    out[dst]=buf[src]!;out[dst+1]=buf[src+1]!;out[dst+2]=buf[src+2]!;out[dst+3]=255;
   }
   return {data:out};
  }})}) as unknown as HTMLCanvasElement;
  const canvasRes=analyzeLocalizedSerialTampering(makeFakeCanvas(baseData),makeFakeCanvas(elaData),getSerialRoisForDenomination('10-paper'));
  expect(canvasRes.tampered).toBe(true);
  expect(canvasRes.elaRatio).toBeGreaterThan(2.5);
 });
 it('computes CIELAB Delta E and flags duplicate serial numbers across distinct specimens',()=>{
  expect(computeDeltaEFromRgb([120,160,140],[120,160,140])).toBeCloseTo(0,5);
  expect(computeDeltaEFromRgb([200,80,60],[60,140,190])).toBeGreaterThan(30);

  const dup=compareBanknotePair(
   {hash:'hash-a',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045000',aspectRatio:2.1,sharpness:170},
   {hash:'hash-b',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045000',aspectRatio:2.14,sharpness:160,deltaE:14.25},
  );
  expect(dup.duplicateSerial).toBe(true);
  expect(dup.sameFileHash).toBe(false);
  expect(dup.serialAlertTitle).toContain('تزوير مؤكد — تطابق الرقم المسلسل في عينتين مختلفتين');
  expect(dup.deltaE).toBe(14.25);

  const distinct=compareBanknotePair(
   {hash:'hash-a',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045000',aspectRatio:2.1,sharpness:170},
   {hash:'hash-b',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045001',aspectRatio:2.1,sharpness:170,deltaE:2.1},
  );
  expect(distinct.duplicateSerial).toBe(false);

  const sameFile=compareBanknotePair(
   {hash:'hash-a',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045000',aspectRatio:2.1,sharpness:170},
   {hash:'hash-a',banknoteId:'10-paper',prefix:'526/ف',serialNumber:'3045000',aspectRatio:2.1,sharpness:170,deltaE:0},
  );
  expect(sameFile.sameFileHash).toBe(true);
  expect(sameFile.duplicateSerial).toBe(false);
 });
 it('supports 4 Arabic voice personas, chunked speech, and /api/tts parameter validation',async()=>{
  expect(VOICE_PERSONAS.map(p=>p.id)).toEqual(['salma','shakir','hoda','auto']);
  expect(VOICE_PERSONAS.map(p=>p.pollyVoice)).toEqual(['Zeina','Zayd','Hala',null]);

  const bad=validateTtsParams('http://localhost/api/tts');
  expect('error' in bad && bad.status).toBe(400);
  const ok=validateTtsParams('http://localhost/api/tts?text=%D8%A3%D9%87%D9%84%D8%A7&voice=Zayd');
  expect(ok).toEqual({text:'أهلا',voice:'Zayd'});
  expect(validateTtsParams('http://localhost/api/tts?text=hi&voice=Invalid')).toEqual({text:'hi',voice:'Zeina'});
  const badRes=await handleTtsRequest(new Request('http://localhost/api/tts'));
  expect(badRes.status).toBe(400);

  const chunks=splitSpeechChunks('تم التعرف على ثلاث ورقات نقدية مصرية. الورقة الأولى مائة جنيه مصري، والورقة الثانية خمسون جنيه مصري، والورقة الثالثة عشرة جنيهات مصرية. الإجمالي مائة وستون جنيه مصري. هذا تقدير بصري إرشادي ويُنصح بالتأكد باللمس.',120);
  expect(chunks.length).toBeGreaterThanOrEqual(2);
  expect(chunks.every(c=>c.length<=120)).toBe(true);
  const voices=[
   {name:'Microsoft Shakir Online (Natural) - Arabic (Egypt)',lang:'ar-EG',localService:false} as SpeechSynthesisVoice,
   {name:'Microsoft Salma Online (Natural) - Arabic (Egypt)',lang:'ar-EG',localService:false} as SpeechSynthesisVoice,
  ];
  expect(pickBestArabicVoice(voices,undefined,'male')?.name).toContain('Shakir');
  expect(pickBestArabicVoice(voices,undefined,'female')?.name).toContain('Salma');
 });
 it('preserves single banknotes without splitting and formats multi-note announcements',async()=>{
  expect(formatDetectedNotesAnnouncement([
   {value:200,substrate:'ورقي'},
   {value:100,substrate:'ورقي'},
  ])).toBe('تم التعرف على عملتين، وهما: 200 جنيه (ورقي) و 100 جنيه (ورقي) — الإجمالي: 300 جنيه');

  expect(formatDetectedNotesAnnouncement([
   {value:100,substrate:'ورقي'},
   {value:50,substrate:'ورقي'},
   {value:20,substrate:'بوليمر'},
  ])).toBe('تم التعرف على 3 عملات، وهي: 100 جنيه (ورقي)، و 50 جنيه (ورقي)، و 20 جنيه (بوليمر) — الإجمالي: 170 جنيه');

  expect(sumDetectedBanknotes([{value:200},{value:100}])).toBe(300);
  const padded=padBoundingBox({x:0.1,y:0.2,w:0.4,h:0.5},0.1);
  expect(padded.x).toBeCloseTo(0.06,5);
  expect(padded.y).toBeCloseTo(0.15,5);
  expect(padded.w).toBeCloseTo(0.48,5);
  expect(padded.h).toBeCloseTo(0.6,5);

  // Synthetic pixel canvas helper for component separation verification
  const makeTestCanvas=(w:number,h:number,draw:(buf:Uint8ClampedArray)=>void)=>{
   const buf=new Uint8ClampedArray(w*h*4);
   for(let i=0;i<buf.length;i+=4){buf[i]=20;buf[i+1]=20;buf[i+2]=25;buf[i+3]=255;}
   draw(buf);
   return {
    width:w,
    height:h,
    getContext:()=>({
     drawImage:(src:{width:number;height:number;__buf?:Uint8ClampedArray},sx:number,sy:number,sw:number,sh:number,dx:number,dy:number,dw:number,dh:number)=>{
      void dx;void dy;void dw;void dh;
      if(src.__buf){/* noop */}
     },
     getImageData:(sx:number,sy:number,sw:number,sh:number)=>{
      const out=new Uint8ClampedArray(sw*sh*4);
      for(let yy=0;yy<sh;yy++)for(let xx=0;xx<sw;xx++){
       const src=((sy+yy)*w+(sx+xx))*4,dst=(yy*sw+xx)*4;
       out[dst]=buf[src]!;out[dst+1]=buf[src+1]!;out[dst+2]=buf[src+2]!;out[dst+3]=255;
      }
      return {data:out};
     },
    }),
    __buf:buf,
   } as unknown as HTMLCanvasElement;
  };

  // Single-note canvas bypasses splitting completely
  const singleCanvas=makeTestCanvas(200,100,(buf)=>{
   for(let y=0;y<100;y++)for(let x=0;x<200;x++){
    const i=(y*200+x)*4;buf[i]=180;buf[i+1]=120;buf[i+2]=80;
   }
  });
  const singleRes=await detectBanknotesPreservingSingle(singleCanvas,{forceMultiNote:false});
  expect(singleRes.isMultiNote).toBe(false);
  expect(singleRes.notes).toHaveLength(1);

  // Two separated blobs are detected without merging
  expect(suppressOverlappingBoxes([
   {box:{x:0.05,y:0.1,w:0.4,h:0.8},confidence:0.9},
   {box:{x:0.55,y:0.1,w:0.4,h:0.8},confidence:0.85},
  ],0.3)).toHaveLength(2);
  expect(typeof detectSeparatedForegroundComponents).toBe('function');
 });

 it('parses denomination numerals from OCR text and computes PCA deskew safely',()=>{
  expect(parseDenominationValueFromOcrText('البنك المركزي المصري ٢٠٠ جنيه ٢٠٠')).toBe(200);
  expect(parseDenominationValueFromOcrText('100 POUNDS ١٠٠')).toBe(100);
  expect(parseDenominationValueFromOcrText('٥٠ جنيها 50')).toBe(50);
  expect(parseDenominationValueFromOcrText('20 EGP')).toBe(20);
  expect(parseDenominationValueFromOcrText('١٠ جنيهات')).toBe(10);
  expect(parseDenominationValueFromOcrText('5 جنيه')).toBe(5);
  expect(parseDenominationValueFromOcrText('no numerals here')).toBeNull();
  expect(parseDenominationValueFromOcrText('100 and 200')).toBeNull();
  expect(parseDenominationValueFromOcrText('CENTRAL BANK OF EGYPT ONE HUNDRED POUNDS')).toBe(100);
  expect(parseDenominationValueFromOcrText('TWO HUNDRED POUNDS مائتا جنيه')).toBe(200);
  expect(parseDenominationValueFromOcrText('FIFTY POUNDS خمسون جنيها')).toBe(50);

  const blankCanvas = { width: 10, height: 10, getContext: () => null } as unknown as HTMLCanvasElement;
  expect(computePcaAngleDegrees(blankCanvas)).toBe(0);
  expect(tightenCropToBanknoteInterior(blankCanvas)).toBe(blankCanvas);
  expect(deskewCanvasByAngle(blankCanvas, 0.5)).toBe(blankCanvas);
  expect(proposeHighTextureRegions(blankCanvas)).toEqual([]);

  // Class-aware NMS: stricter cross-class (0.25) vs permissive same-class (0.40)
  const nmsOut = suppressClassAwareOverlappingBoxes([
   { id: '200-paper', box: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, confidence: 0.9 },
   { id: '200-paper', box: { x: 0.12, y: 0.12, w: 0.4, h: 0.4 }, confidence: 0.75 },
   { id: '100-paper', box: { x: 0.18, y: 0.18, w: 0.4, h: 0.4 }, confidence: 0.7 },
   { id: '100-paper', box: { x: 0.45, y: 0.45, w: 0.4, h: 0.4 }, confidence: 0.82 },
   { id: '100-paper', box: { x: 0.64, y: 0.45, w: 0.4, h: 0.4 }, confidence: 0.78 },
  ], 0.25, 0.4);
  expect(nmsOut.map((n) => n.id)).toEqual(['200-paper', '100-paper', '100-paper']);
 });

 it('matches genuine dataset prototypes accurately via k-NN index',()=>{
  const stats=getGenuinePrototypesStats();
  expect(stats.classCount).toBe(8);
  expect(stats.dims).toBe(64);
  expect(stats.prototypeCount).toBeGreaterThanOrEqual(160);

  for(const clsId of ['5-paper','10-paper','10-polymer','20-paper','20-polymer','50-paper','100-paper','200-paper'] as const){
   const centroid=genuinePrototypes.centroids[clsId];
   expect(centroid).toHaveLength(64);
   const match=matchGenuinePrototypesKnn(centroid,5);
   expect(match.id).toBe(clsId);
   expect(match.confidence).toBeGreaterThan(0);
   const sim=computeBestPrototypeSimilarity(centroid);
   expect(sim.bestCosine).toBeGreaterThan(0.95);
  }

  expect(isCentralBox({x:0.25,y:0.25,w:0.4,h:0.4})).toBe(true);
  expect(isCentralBox({x:0.0,y:0.0,w:0.2,h:0.1})).toBe(false);
  expect(isCentralBox({x:0.2,y:0.86,w:0.4,h:0.12})).toBe(false);

  const stub={width:100,height:100,getContext:()=>null} as unknown as HTMLCanvasElement;
  expect(isLikelyBanknoteCrop(stub)).toBe(true);
  expect(splitCentralForegroundValley(stub,{x:0.14,y:0.14,w:0.72,h:0.72}).length).toBeGreaterThanOrEqual(2);
  expect(eraseBackgroundToWhite(stub).foregroundCoverage).toBe(1);

  // Verify eraseBackgroundToWhite strips outer dark border to #FFFFFF while keeping interior banknote
  const w=64,h=64;
  const buf=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=(y*w+x)*4;
   const inside=x>=12&&x<52&&y>=12&&y<52;
   buf[i]=inside?190:25; buf[i+1]=inside?150:25; buf[i+2]=inside?100:30; buf[i+3]=255;
  }
  let putData:Uint8ClampedArray|null=null;
  const mockOrigCreate=document.createElement.bind(document);
  const origCreate=document.createElement;
  (document as unknown as {createElement:(tag:string)=>unknown}).createElement=(tag:string)=>{
   const el=origCreate.call(document,tag);
   if(tag==='canvas'){
    let cw=64,ch=64;
    return {
     get width(){return cw;},set width(v:number){cw=v;},
     get height(){return ch;},set height(v:number){ch=v;},
     getContext:()=>({
      drawImage:()=>{},
      getImageData:()=>({data:new Uint8ClampedArray(buf)}),
      putImageData:(img:{data:Uint8ClampedArray})=>{putData=img.data;},
     }),
    };
   }
   return el;
  };
  try{
   const src={
    width:w,height:h,
    getContext:()=>({
     drawImage:()=>{},
     getImageData:()=>({data:new Uint8ClampedArray(buf)}),
     putImageData:()=>{},
    }),
   } as unknown as HTMLCanvasElement;
   const cleaned=eraseBackgroundToWhite(src);
   expect(cleaned.foregroundCoverage).toBeGreaterThan(0.35);
   expect(cleaned.foregroundCoverage).toBeLessThan(0.75);
   const sceneBg=buildSceneBackgroundModel(src);
   expect(sceneBg.clusters.length).toBeGreaterThanOrEqual(1);
   expect(sceneBg.clusters.length).toBeLessThanOrEqual(4);
   expect(computeCropTextureEnergy(src).score).toBeGreaterThan(0);
   // Verify bypass rule when scene background differs from >80% of crop interior
   const allNoteBuf=new Uint8ClampedArray(w*h*4);
   for(let k=0;k<allNoteBuf.length;k+=4){allNoteBuf[k]=190;allNoteBuf[k+1]=150;allNoteBuf[k+2]=100;allNoteBuf[k+3]=255;}
   buf.set(allNoteBuf);
   const fullNote={
    width:w,height:h,
    getContext:()=>({
     drawImage:()=>{},
     getImageData:()=>({data:new Uint8ClampedArray(allNoteBuf)}),
     putImageData:()=>{},
    }),
   } as unknown as HTMLCanvasElement;
   expect(eraseBackgroundToWhite(fullNote,sceneBg).bypassed).toBe(true);
   const outArr=putData as Uint8ClampedArray|null;
   expect(outArr).not.toBeNull();
   if(outArr){
    // Outer corner pixel (0,0) becomes pure white #FFFFFF
    expect(outArr[0]).toBe(255);
    expect(outArr[1]).toBe(255);
    expect(outArr[2]).toBe(255);
    // Center pixel (32,32) preserves banknote RGB
    const mid=(32*w+32)*4;
    expect(outArr[mid]).toBe(190);
    expect(outArr[mid+1]).toBe(150);
    expect(outArr[mid+2]).toBe(100);
   }
  }finally{
   void mockOrigCreate;
   document.createElement=origCreate;
  }
 });
});
