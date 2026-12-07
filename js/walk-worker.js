// Distances are metres from projected OSM edge geometries; display coordinates WGS84.
let manifest, links, lengths, offsets, geometry, adjacency, starts, cached,medicalFacilities=[];
class Heap {
  constructor(){this.a=[];}
  push(v){const a=this.a;let i=a.length;a.push(v);while(i){const p=(i-1)>>1;if(a[p][0]<=v[0])break;a[i]=a[p];i=p;}a[i]=v;}
  pop(){const a=this.a,top=a[0],v=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let j=i*2+1;if(j+1<a.length&&a[j+1][0]<a[j][0])j++;if(a[j][0]>=v[0])break;a[i]=a[j];i=j;}a[i]=v;}return top;}
}
async function loadArray(parts,Type){
  const chunks=await Promise.all(parts.map(async p=>{const r=await fetch('../data/'+p.name);if(!r.ok)throw Error('보행망 파일을 읽지 못했어요');return new Uint8Array(await r.arrayBuffer());}));
  const bytes=new Uint8Array(chunks.reduce((n,a)=>n+a.length,0));let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}return new Type(bytes.buffer);
}
async function init(facilities=[]){
 medicalFacilities=facilities;
 const r=await fetch('../data/network.json');if(!r.ok)throw Error('보행망 목록을 읽지 못했어요');manifest=await r.json();
 [links,lengths,offsets,geometry]=await Promise.all([loadArray(manifest.files.links,Uint32Array),loadArray(manifest.files.lengths,Float32Array),loadArray(manifest.files.offsets,Uint32Array),loadArray(manifest.files.geometry,Float32Array)]);
 const n=manifest.nodeCount;starts=new Uint32Array(n+1);
 for(let e=0;e<lengths.length;e++)starts[links[e*4]+1]++;
 for(let i=1;i<=n;i++)starts[i]+=starts[i-1];
 const curs=starts.slice();adjacency=new Uint32Array(lengths.length);
 for(let e=0;e<lengths.length;e++)adjacency[curs[links[e*4]]++]=e;
 postMessage({type:'ready'});
}
function getDistances(c){
 if(cached?.id===c.id)return cached.dist;
 const dist=new Float64Array(manifest.nodeCount);dist.fill(Infinity);const heap=new Heap();
 const seed=(node,d)=>{if(d<dist[node]){dist[node]=d;heap.push([d,node]);}};
 const e=c.edge;seed(links[e*4],c.snap+c.position);seed(links[e*4+1],c.snap+Math.max(0,lengths[e]-c.position));
 while(heap.a.length){const [d,u]=heap.pop();if(d!==dist[u]||d>3000)continue;
  for(let p=starts[u];p<starts[u+1];p++){const edge=adjacency[p],v=links[edge*4+1],nd=d+lengths[edge];if(nd<=3000&&nd<dist[v]){dist[v]=nd;heap.push([nd,v]);}}
 }
 cached={id:c.id,dist};return dist;
}
function coordinateAt(gid,metres){
 const a=offsets[gid],b=offsets[gid+1];let lo=a,hi=b-1;
 while(lo<hi){const mid=(lo+hi)>>1;if(geometry[mid*3+2]<metres)lo=mid+1;else hi=mid;}
 const j=lo;if(j===a)return [127+geometry[j*3],37+geometry[j*3+1]];
 const p=j-1,den=geometry[j*3+2]-geometry[p*3+2];const t=den?Math.max(0,Math.min(1,(metres-geometry[p*3+2])/den)):0;
 return [127+geometry[p*3]+t*(geometry[j*3]-geometry[p*3]),37+geometry[p*3+1]+t*(geometry[j*3+1]-geometry[p*3+1])];
}
function sliceGeometry(gid,lo,hi){
 const result=[coordinateAt(gid,lo)];for(let i=offsets[gid];i<offsets[gid+1];i++){const d=geometry[i*3+2];if(d>lo&&d<hi)result.push([127+geometry[i*3],37+geometry[i*3+1]]);}result.push(coordinateAt(gid,hi));return result;
}
function facilityDistance(c,f,dist){
 const e=f.edge,len=lengths[e],position=Math.max(0,Math.min(len,f.position));
 let distance=Math.min(dist[links[e*4]]+position,dist[links[e*4+1]]+len-position)+f.snap;
 if(links[c.edge*4+2]===links[e*4+2]){
  const a=links[c.edge*4+3]?lengths[c.edge]-c.position:c.position;
  const b=links[e*4+3]?len-position:position;
  distance=Math.min(distance,c.snap+Math.abs(a-b)+f.snap);
 }
 return distance;
}
function reachableFacilities(c,dist,speed,minutes,conditions){
 const types=conditions?.facilities||[],departments=conditions?.departments||[];
 const counts=Object.fromEntries(types.map(t=>[t,0])),items=[];
 for(let index=0;index<medicalFacilities.length;index++){
  const f=medicalFacilities[index];if(!types.includes(f.type))continue;
  if(f.type!=='약국'&&departments.length&&!departments.some(d=>f.departments.includes(d)))continue;
  const distance=facilityDistance(c,f,dist),time=distance/speed/60;
  if(time<=minutes+1e-7){counts[f.type]++;items.push({index,distance,minutes:time});}
 }
 items.sort((a,b)=>a.distance-b.distance);
 return {items,counts};
}
function calculate(c,speed,minutes,conditions){
 const budget=speed*minutes*60;if(!(budget>0&&budget<=3000))throw Error('지원하는 보행거리 범위를 벗어났어요');
 const dist=getDistances(c),ranges=new Map();
 const add=(gid,lo,hi)=>{if(hi-lo<.01)return;if(!ranges.has(gid))ranges.set(gid,[]);ranges.get(gid).push([lo,hi]);};
 let reached=0;for(let u=0;u<dist.length;u++){if(dist[u]>budget)continue;reached++;
  for(let p=starts[u];p<starts[u+1];p++){const e=adjacency[p],gid=links[e*4+2],reverse=links[e*4+3],len=lengths[e],available=Math.min(len,budget-dist[u]);add(gid,reverse?len-available:0,reverse?len:available);}
 }
 const e=c.edge,gid=links[e*4+2],len=lengths[e],position=links[e*4+3]?len-c.position:c.position,remaining=Math.max(0,budget-c.snap);
 add(gid,Math.max(0,position-remaining),Math.min(len,position+remaining));
 const features=[];let roadLength=0;
 for(const [gid,intervals]of ranges){intervals.sort((a,b)=>a[0]-b[0]);const merged=[];for(const r of intervals){const last=merged.at(-1);if(last&&r[0]<=last[1]+.01)last[1]=Math.max(last[1],r[1]);else merged.push([...r]);}
  for(const [lo,hi]of merged){roadLength+=hi-lo;features.push({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:sliceGeometry(gid,lo,hi)}});}
 }
 return {geojson:{type:'FeatureCollection',features},budget,reached,roadLength,snap:c.snap,medical:reachableFacilities(c,dist,speed,minutes,conditions)};
}
self.onmessage=async({data})=>{try{if(data.type==='init')await init(data.facilities);else if(data.type==='calculate')postMessage({type:'result',requestId:data.requestId,...calculate(data.complex,data.speed,data.minutes,data.conditions)});}catch(e){postMessage({type:'error',requestId:data.requestId,message:e.message});}};
