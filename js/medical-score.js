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
