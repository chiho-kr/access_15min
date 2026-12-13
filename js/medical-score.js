/* Nearest access 70% + additional choices 30%, k=2; rank ratio q=.8.
   Tiers control eligibility/display only, never scoring. No rounded travel times. */
function medicalDepartmentScore(nearestMinutes,count){
 if(!Number.isInteger(count)||count<0)return {score:null,distanceScore:null,choiceScore:null};
 if(count===0)return {score:0,distanceScore:0,choiceScore:0};
 if(!Number.isFinite(nearestMinutes)||nearestMinutes<0)return {score:null,distanceScore:null,choiceScore:null};
 const distanceScore=100*2**(-nearestMinutes/15);
 const choiceScore=100*(-Math.expm1(-(count-1)/2));
 return {score:.7*distanceScore+.3*choiceScore,distanceScore,choiceScore};
}
function medicalScoreOptions(conditions={}){
 const options=[...new Set([...(conditions.departments||[]),...(conditions.includePharmacy?['약국']:[])])];
 return [...new Set([...(conditions.priorities||[]).filter(d=>options.includes(d)),...options])];
}
function combineMedicalScores(values,conditions={}){
 const options=medicalScoreOptions(conditions),q=.8;
 if(!options.length)return {status:'no_selection',total:null,perDepartment:[]};
 const raw=options.map((_,i)=>q**i),sum=raw.reduce((a,b)=>a+b,0);
 const perDepartment=options.map((department,i)=>({department,rank:i+1,weight:raw[i]/sum,score:values[department]}));
 if(perDepartment.some(d=>!Number.isFinite(d.score)))return {status:'unavailable',total:null,perDepartment:[]};
 return {status:'ready',q,total:perDepartment.reduce((s,d)=>s+d.weight*d.score,0),perDepartment};
}
function indexedMedicalScore(id,conditions,speed,index,data){
 if(!index||!data)return {status:'loading',total:null,perDepartment:[]};
 const offset=index.offsets.get(id),si=index.speeds.findIndex(s=>Math.abs(s-speed)<1e-8),mi=index.minutes.indexOf(conditions.walkMode==='combined'?20:Number(conditions.walkMinutes));
 if(offset===undefined||si<0||mi<0)return {status:'unavailable',total:null,perDepartment:[]};
 const start=((offset*index.speeds.length+si)*index.minutes.length+mi)*index.departments.length;
 return combineMedicalScores(Object.fromEntries(index.departments.map((d,i)=>[d,data[start+i]])),conditions);
}
function indexedCommonMedicalScore(id,conditions,index,data){
 // Common score: fixed 14 subjects, standard speed; personal selection is irrelevant.
 if(!index||!data)return {status:'loading',total:null};
 const offset=index.offsets.get(id),si=index.speeds.indexOf(1.32),mi=index.minutes.indexOf(conditions.walkMode==='combined'?20:Number(conditions.walkMinutes));
 if(offset===undefined||si<0||mi<0)return {status:'unavailable',total:null};
 const start=((offset*index.speeds.length+si)*index.minutes.length+mi)*index.departments.length;
 let total=0;
 for(let j=0;j<index.departments.length;j++){
  const value=data[start+j];if(!Number.isFinite(value))return {status:'unavailable',total:null};total+=value;
 }
 return {status:'ready',total:total/index.departments.length};
}

// Concatenate manifest-ordered parts without changing Float64 score values.
async function loadMedicalScoreData(index,baseUrl,fetcher=fetch){
 const expected=index.shape.reduce((n,v)=>n*v,1)*8;
 if(!Array.isArray(index.parts)||!index.parts.length||index.parts.reduce((n,p)=>n+p.byteLength,0)!==expected)throw Error('의료 적합도 파일 목록이 맞지 않아요. 새로고침해 주세요.');
 const buffers=await Promise.all(index.parts.map(async part=>{
  if(!Number.isSafeInteger(part.byteLength)||part.byteLength<=0||part.byteLength%8!==0)throw Error('의료 적합도 파일 크기가 맞지 않아요.');
  const response=await fetcher(new URL(part.file,baseUrl));
  if(!response.ok)throw Error('의료 적합도 자료를 읽지 못했어요. 새로고침해 주세요.');
  const buffer=await response.arrayBuffer();
  if(buffer.byteLength!==part.byteLength)throw Error('의료 적합도 자료 크기가 맞지 않아요. 새로고침해 주세요.');
  return buffer;
 }));
 const bytes=new Uint8Array(expected);let offset=0;
 for(const buffer of buffers){bytes.set(new Uint8Array(buffer),offset);offset+=buffer.byteLength;}
 return new Float64Array(bytes.buffer);
}
// Compare all scored site complexes in the same administrative dong, independent of search filters.
// Inclusive upper percentile: tied scores occupy the same band; all ties yields top 100%.
function medicalCommonRanks(complexes,conditions,index,data,groups){
 const pools=new Map(),ranks=new Map();if(!groups)return ranks;
 for(const c of complexes){const code=groups.complexGroups[c.id],score=indexedCommonMedicalScore(c.id,conditions,index,data).total;
  if(!code||!Number.isFinite(score))continue;
  if(!pools.has(code))pools.set(code,[]);pools.get(code).push({id:c.id,score});
 }
 for(const [code,rows] of pools){
  rows.sort((a,b)=>b.score-a.score);
  for(let i=0;i<rows.length;){let end=i+1;while(end<rows.length&&Math.abs(rows[end].score-rows[i].score)<1e-9)end++;
   const info={name:groups.groups[code],count:rows.length,rank:i+1,ties:end-i,upperPercent:100*end/rows.length};
   for(let j=i;j<end;j++)ranks.set(rows[j].id,info);i=end;
  }
 }
 return ranks;
}
function medicalCommonRankText(info,compact=false){
 if(!info)return '행정동 내 순위 · 비교 자료 확인 필요';
 const name=compact?info.name.trim().split(/\s+/).pop():info.name;
 if(info.count<2)return `${name} · 비교 단지 1개로 순위 제공 안 함`;
 const percent=Math.min(100,Math.max(.1,Math.ceil(info.upperPercent*10-1e-9)/10));
 if(compact)return `${name} 내 상위 ${percent}%`;
 return `${info.name} 내 상위 ${percent}% · ${info.count}개 단지 기준${info.ties>1?' · 동점 포함':''}`;
}
// Categories use the same one-decimal value displayed beside the badge.
function medicalFitCategory(score){
 if(!Number.isFinite(score))return null;
 const displayed=Math.round(score*10)/10;
 return displayed>=80?{key:'fit',label:'적합'}:displayed>=60?{key:'moderate',label:'보통'}:{key:'below',label:'미달'};
}

function medicalFitFace(key){
 const mouths={fit:'M9 21 Q16 28 23 21',moderate:'M10 23 H22',below:'M9 25 Q16 18 23 25'};
 if(!mouths[key])return '';
 return `<svg class="fit-face" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle cx="10.5" cy="12" r="2" fill="currentColor"/><circle cx="21.5" cy="12" r="2" fill="currentColor"/><path d="${mouths[key]}" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>`;
}
