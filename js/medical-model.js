// Nearest access and additional unique providers; display tiers do not change scores.
function medicalSelection(facilities,reachable,conditions={}){
 const departments=[...new Set(conditions.departments||[])];
 const includePharmacy=conditions.includePharmacy??(conditions.facilities||[]).includes('약국');
 const options=[...departments,...(includePharmacy?['약국']:[])];
 const priorities=[...new Set([...(conditions.priorities||[]).filter(d=>options.includes(d)),...options])];
 const types=[...(conditions.facilities||[]).filter(t=>['1차 의원','2차 병원'].includes(t)),...(includePharmacy?['약국']:[])];
 const counts=Object.fromEntries(types.map(t=>[t,0])),items=[],seen=new Set();
 const perDepartment=priorities.map((department,i)=>({department,rank:i+1,count:0,nearestMinutes:null}));
 for(const item of [...reachable].sort((a,b)=>a.distance-b.distance)){
  const f=facilities[item.index],key=f.id??item.index;if(seen.has(key))continue;seen.add(key);
  for(const entry of perDepartment){
   const matches=entry.department==='약국'?f.type==='약국':['1차 의원','2차 병원'].includes(f.type)&&(f.departments||[]).includes(entry.department);
   if(matches){entry.count++;entry.nearestMinutes=entry.nearestMinutes===null?item.minutes:Math.min(entry.nearestMinutes,item.minutes);}
  }
  if(!types.includes(f.type)||(f.type!=='약국'&&departments.length&&!departments.some(d=>(f.departments||[]).includes(d))))continue;
  counts[f.type]++;items.push(item);
 }
 for(const entry of perDepartment)Object.assign(entry,medicalDepartmentScore(entry.nearestMinutes,entry.count));
 const score=combineMedicalScores(Object.fromEntries(perDepartment.map(d=>[d.department,d.score])),{...conditions,includePharmacy});
 return {items,counts,score,scoreInputs:{perDepartment,tierWeights:'equal',displayFiltersApplied:false,weightsStatus:'configured',q:.8,model:'nearest-choice-70-30-k2'}};
}
