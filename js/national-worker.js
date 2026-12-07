/* Preserve the prepared Seoul calculation; load other areas on demand. */
importScripts('../vendor/proj4.js','walk-worker.js');
const seoulHandler=self.onmessage;
proj4.defs('EPSG:5179','+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
const projection=proj4('EPSG:4326','EPSG:5179');
const regionalCache=new Map();let medicalIndexPromise;
function progress(id,message){postMessage({type:'progress',requestId:id,message});}

function regionSpec(c){
 const [x,y]=projection.forward([c.lon,c.lat]),gx=Math.floor(x/1000),gy=Math.floor(y/1000),a=projection.inverse([gx*1000-1800,gy*1000-1800]),b=projection.inverse([(gx+1)*1000+1800,(gy+1)*1000+1800]);
 return {key:`small_${gx}_${gy}`,west:Math.min(a[0],b[0]),south:Math.min(a[1],b[1]),east:Math.max(a[0],b[0]),north:Math.max(a[1],b[1])};
}
let walkTileIndexPromise;
async function fetchOSM(spec,id){
 if(!walkTileIndexPromise)walkTileIndexPromise=fetch('../data/national/walk_index.json').then(r=>{if(!r.ok)throw Error('전국 보행망 자료를 읽지 못했어요.');return r.json();}).catch(e=>{walkTileIndexPromise=null;throw e;});
 if(typeof DecompressionStream==='undefined')throw Error('최신 Chrome 또는 Safari에서 보행망 계산을 이용해 주세요.');
 const index=await walkTileIndexPromise,keys=[];
 for(let y=Math.floor(spec.south*20);y<=Math.floor(spec.north*20);y++)for(let x=Math.floor(spec.west*20);x<=Math.floor(spec.east*20);x++){const key=`${y}_${x}`;if(index.tiles[key])keys.push(key);}
 progress(id,'선택한 지역의 보행망 파일을 불러오고 있어요.');
 const parts=await Promise.all(keys.map(async key=>{const r=await fetch(`../data/national/walk/${key}.bin`);if(!r.ok)throw Error('지역 보행망 파일을 읽지 못했어요. 이 조건으로 찾기를 다시 눌러주세요.');return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();}));
 const nodes=new Map(),pairs=new Set(),ways=[];
 for(const part of parts){for(const n of part.nodes)nodes.set(n[0],{type:'node',id:n[0],lon:n[1],lat:n[2]});for(const [a,b] of part.edges){const u=part.nodes[a][0],v=part.nodes[b][0],key=u<v?`${u}_${v}`:`${v}_${u}`;if(pairs.has(key))continue;pairs.add(key);ways.push({type:'way',nodes:[u,v]});}}
 return {elements:[...nodes.values(),...ways]};
}

function makeGraph(raw){
 const source=new Map(raw.elements.filter(e=>e.type==='node').map(e=>[e.id,e])),nodeIndex=new Map(),nodes=[],edges=[],adj=[],grid=new Map();
 const node=id=>{if(nodeIndex.has(id))return nodeIndex.get(id);const n=source.get(id);if(!n)return null;const index=nodes.length,[x,y]=projection.forward([n.lon,n.lat]);nodes.push({x,y,lon:n.lon,lat:n.lat});adj.push([]);nodeIndex.set(id,index);return index;};
 for(const way of raw.elements){if(way.type!=='way'||!way.nodes)continue;for(let j=1;j<way.nodes.length;j++){
  const a=node(way.nodes[j-1]),b=node(way.nodes[j]);if(a===null||b===null||a===b)continue;const p=nodes[a],q=nodes[b],length=Math.hypot(q.x-p.x,q.y-p.y);if(length<.001)continue;
  const index=edges.length;edges.push({a,b,length});adj[a].push({to:b,length,edge:index});adj[b].push({to:a,length,edge:index});
  for(let x=Math.floor(Math.min(p.x,q.x)/100);x<=Math.floor(Math.max(p.x,q.x)/100);x++)for(let y=Math.floor(Math.min(p.y,q.y)/100);y<=Math.floor(Math.max(p.y,q.y)/100);y++){const key=`${x}_${y}`;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(index);}
 }}
 if(!edges.length)throw Error('이 지역에서 연결 가능한 보행로를 찾지 못했어요.');
 return {nodes,edges,adj,grid};
}
function snapPoint(graph,point){
 const [x,y]=projection.forward([point.lon,point.lat]),gx=Math.floor(x/100),gy=Math.floor(y/100),candidates=new Set();
 for(let ix=gx-2;ix<=gx+2;ix++)for(let iy=gy-2;iy<=gy+2;iy++)for(const edge of graph.grid.get(`${ix}_${iy}`)||[])candidates.add(edge);
 let best=null;
 for(const index of candidates){const e=graph.edges[index],p=graph.nodes[e.a],q=graph.nodes[e.b],dx=q.x-p.x,dy=q.y-p.y,t=Math.max(0,Math.min(1,((x-p.x)*dx+(y-p.y)*dy)/(dx*dx+dy*dy))),distance=Math.hypot(x-p.x-t*dx,y-p.y-t*dy);if(!best||distance<best.snap)best={edge:index,position:t*e.length,snap:distance};}
 return best;
}
async function fetchMedical(spec){
 if(!medicalIndexPromise)medicalIndexPromise=fetch('../data/national/medical_index.json').then(r=>{if(!r.ok)throw Error('의료시설 자료 목록을 읽지 못했어요.');return r.json();}).catch(e=>{medicalIndexPromise=null;throw e;});
 const index=await medicalIndexPromise,keys=[];for(let y=Math.floor(spec.south*4);y<=Math.floor(spec.north*4);y++)for(let x=Math.floor(spec.west*4);x<=Math.floor(spec.east*4);x++){const key=`${y}_${x}`;if(index.tiles[key])keys.push(key);}
 const arrays=await Promise.all(keys.map(async key=>{const r=await fetch(`../data/national/medical/${key}.json`);if(!r.ok)throw Error('지역 의료시설 자료를 읽지 못했어요.');return r.json();}));
 return arrays.flat().filter(f=>f.lon>=spec.west&&f.lon<=spec.east&&f.lat>=spec.south&&f.lat<=spec.north);
}
async function getRegion(c,id){
 const spec=regionSpec(c);
 if(!regionalCache.has(spec.key)){
  const promise=(async()=>{const [raw,medical]=await Promise.all([fetchOSM(spec,id),fetchMedical(spec)]);progress(id,'길의 연결 관계와 의료시설 위치를 정리하고 있어요.');const graph=makeGraph(raw),facilities=[];let excluded=0;
   for(const f of medical){const snap=snapPoint(graph,f);if(snap&&snap.snap<=150)facilities.push({...f,...snap});else excluded++;}
   return {...graph,facilities,excluded,spec};})();regionalCache.set(spec.key,promise);promise.catch(()=>regionalCache.delete(spec.key));
  if(regionalCache.size>3){for(const key of regionalCache.keys())if(key!==spec.key){regionalCache.delete(key);break;}}
 }
 return regionalCache.get(spec.key);
}
function distancesFrom(graph,start){
 const dist=new Float64Array(graph.nodes.length);dist.fill(Infinity);const heap=new Heap(),edge=graph.edges[start.edge];
 const seed=(u,d)=>{if(d<dist[u]){dist[u]=d;heap.push([d,u]);}};seed(edge.a,start.snap+start.position);seed(edge.b,start.snap+edge.length-start.position);
 while(heap.a.length){const[d,u]=heap.pop();if(d!==dist[u]||d>3000)continue;for(const e of graph.adj[u]){const nd=d+e.length;if(nd<=3000&&nd<dist[e.to]){dist[e.to]=nd;heap.push([nd,e.to]);}}}return dist;
}
function regionalResult(graph,c,speed,minutes,conditions){
 const start=snapPoint(graph,c);if(!start||start.snap>150)throw Error(`단지와 보행로 연결을 확인해야 해요${start?' ('+Math.round(start.snap)+'m)':''}. 다른 단지를 선택해 주세요.`);
 const budget=speed*minutes*60;if(!(budget>0&&budget<=1600))throw Error('지원하는 보행거리 범위를 벗어났어요.');
 if(graph.cached?.id!==c.id)graph.cached={id:c.id,dist:distancesFrom(graph,start)};
 const dist=graph.cached.dist,features=[];let roadLength=0,reached=0;
 for(const d of dist)if(d<=budget)reached++;
 for(let i=0;i<graph.edges.length;i++){
  const e=graph.edges[i],intervals=[],a=graph.nodes[e.a],b=graph.nodes[e.b];
  const fromA=Math.min(e.length,budget-dist[e.a]),fromB=Math.min(e.length,budget-dist[e.b]);
  if(fromA>0)intervals.push([0,fromA]);if(fromB>0)intervals.push([e.length-fromB,e.length]);
  if(i===start.edge&&budget>start.snap)intervals.push([Math.max(0,start.position-budget+start.snap),Math.min(e.length,start.position+budget-start.snap)]);
  intervals.sort((a,b)=>a[0]-b[0]);const merged=[];for(const r of intervals){const last=merged.at(-1);if(last&&r[0]<=last[1]+.001)last[1]=Math.max(last[1],r[1]);else merged.push([...r]);}
  for(const [lo,hi]of merged){if(hi<=lo)continue;const at=d=>[a.lon+(b.lon-a.lon)*d/e.length,a.lat+(b.lat-a.lat)*d/e.length];features.push({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[at(lo),at(hi)]}});roadLength+=hi-lo;}
 }
 const types=conditions.facilities||[],depts=conditions.departments||[],counts=Object.fromEntries(types.map(t=>[t,0])),items=[];
 for(let index=0;index<graph.facilities.length;index++){
  const f=graph.facilities[index];if(!types.includes(f.type)||(f.type!=='약국'&&depts.length&&!depts.some(d=>f.departments.includes(d))))continue;
  const e=graph.edges[f.edge];let distance=Math.min(dist[e.a]+f.position,dist[e.b]+e.length-f.position)+f.snap;
  if(f.edge===start.edge)distance=Math.min(distance,start.snap+Math.abs(start.position-f.position)+f.snap);
  const time=distance/speed/60;if(time<=minutes+1e-7){counts[f.type]++;items.push({index,minutes:time,distance});}
 }
 items.sort((a,b)=>a.distance-b.distance);
 return {geojson:{type:'FeatureCollection',features},medical:{counts,items},facilities:graph.facilities,snap:start.snap,budget,reached,roadLength,
          networkSource:'OSM nationwide static tiles',networkRegion:graph.spec.key,medicalConnectionReview:graph.excluded};
}
self.onmessage=async({data})=>{
 if(data.type!=='calculate'||data.complex.networkMode==='seoul'){await seoulHandler({data});return;}
 try{progress(data.requestId,'선택한 단지 주변의 보행망을 확인하고 있어요.');const graph=await getRegion(data.complex,data.requestId);const result=regionalResult(graph,data.complex,data.speed,data.minutes,data.conditions||{});postMessage({type:'result',requestId:data.requestId,...result});}
 catch(e){postMessage({type:'error',requestId:data.requestId,message:e.name==='AbortError'?'지역 보행망 요청 시간이 초과됐어요. 잠시 후 이 조건으로 찾기를 다시 눌러주세요.':e.message});}
};
