import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const C=require('/home/user/pl-bookings/assets/core.js');
const A=await import('/home/user/pl-bookings/scripts/accas.mjs');
for(const L of A.LEAGUES){
const d=A.loadConsts(L.data,[L.players,'REFS']),f=A.loadConsts(L.fixtures,[L.fx]);
const players=d[L.players],refs=d.REFS||[],fixtures=f[L.fx];
const pr=A.priors(players);for(const p of players)p._y90=A.shrunk(p,pr);
const avgs=A.leagueAverages(refs);const der=A.derbySet(L.code);
const fxs=fixtures.filter(x=>x.r===17&&['VAL|ESP','SEV|RAC','OSA|VIL','DEP|RMA'].includes(x.h+'|'+x.a));
console.log(`\n### ${L.code} (${fxs.length})`);
const out=[];
for(const fx of fxs){
  const hit=fx.ref?C.matchRefName(fx.ref,refs.map(r=>r.n)):null;const ref=hit?refs.find(r=>r.n===hit):null;
  const rf=ref?C.refCardFactor(ref,avgs,{}):1;const dy=der.has([fx.h,fx.a].sort().join('|'));const fac=rf*(dy?A.DERBY_BOOST_FOR(L.code):1);
  const mh=A.magnetFor(L,fixtures,fx,fx.a),ma=A.magnetFor(L,fixtures,fx,fx.h);
  const H=A.sideTop(players,fx.h,fac,mh.value),W=A.sideTop(players,fx.a,fac,ma.value);
  if(!H.length||!W.length) continue;
  const m=C.teamCardMarkets(H.map(c=>c.prob),W.map(c=>c.prob),[3.5,4.5]);
  const top=[...H,...W].sort((a,b)=>b.prob-a.prob).slice(0,5).map(c=>`${c.p.c} ${c.p.n} ${(c.prob*100).toFixed(0)}%`).join(', ');
  out.push([m.expected,`${fx.d.slice(5,10)} ${fx.h} v ${fx.a}${dy?' DERBY':''} | ref ${fx.ref||'-'} ${ref?ref.ypg+'ypg '+ref.n+' g'+(ref.games||ref.g||''):''} x${rf.toFixed(2)} | mag ${fx.h} x${mh.value.toFixed(2)} ${fx.a} x${ma.value.toFixed(2)} | exp ${m.expected.toFixed(2)} (${m.expectedHome.toFixed(2)}-${m.expectedAway.toFixed(2)}) o3.5 ${(m.over[3.5]*100).toFixed(0)}% | ${top}`]);
}
out.sort((a,b)=>b[0]-a[0]).forEach(o=>console.log(o[1]));
}
