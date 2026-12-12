/* Eligibility is separate from ranking and display counts. Distances remain unrounded for thresholds. */
function evaluateMedicalSearch(complex,conditions,access,speed){
 const tiers=[...new Set((conditions.facilities||[]).filter(t=>t==='1차 의원'||t==='2차 병원'))];
 const departments=[...new Set(conditions.departments||[])];
 const pharmacy=conditions.includePharmacy===true;
 if(!departments.length&&!pharmacy)return {matches:true};
 if(!(speed>0))return {matches:false,reason:'walking_speed_unavailable'};
 const minutes=conditions.walkMode==='combined'?20:Number(conditions.walkMinutes);
 const budget=speed*minutes*60;
 if(!access||!(budget>0)||budget>access.maxDistanceMetres+1e-7)return {matches:false,reason:'access_data_unavailable'};
 const row=access.complexes[complex.id];
 if(!row||row.status!=='ready')return {matches:false,reason:'connection_review'};
 const reachable=(type,department)=>{
  const i=access.columns.findIndex(col=>col.type===type&&col.department===department);
  const distance=i>=0?row.distances[i]:null;
  return typeof distance==='number'&&Number.isFinite(distance)&&distance>=0&&distance<=budget+1e-7;
 };
 if(departments.length){
  const missing=departments.filter(dept=>!tiers.some(type=>reachable(type,dept)));
  if(missing.length)return {matches:false,reason:'missing_departments',missingDepartments:missing};
 }
 if(pharmacy&&!reachable('약국',null))return {matches:false,reason:'missing_pharmacy'};
 return {matches:true};
}
