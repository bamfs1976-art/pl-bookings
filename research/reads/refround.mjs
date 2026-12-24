/* One round on usual minutes, with referees named off-feed.
   node research/reads/refround.mjs <PL|EFLC|LL|SA> <round> <refs.json>
   refs.json: {"HOME|AWAY": "Referee Name", ...} */
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require=createRequire(import.meta.url);
const C=require('../../assets/core.js');
const A=await import('../../scripts/accas.mjs');
const [code,ROUND,refFile]=[process.argv[2],+process.argv[3],process.argv[4]];
const REFOVR=refFile?JSON.parse(readFileSync(refFile,'utf8')):{};
const L=A.LEAGUES.find(l=>l.code===code);
const d=A.loadConsts(L.data,[L.players,'REFS']),f=A.loadConsts(L.fixtures,[L.fx]);
const players=d[L.players],refs=d.REFS||[],fixtures=f[L.fx];
const pr=A.priors(players);for(const p of players)p._y90=A.shrunk(p,pr);
const avgs=A.leagueAverages(refs);const der=A.derbySet(code);
function side(club,fac,opp){const squad=players.filter(p=>p.c===club&&p._y90!=null);
  const w=C.minuteWeights(squad.map(p=>p.min),11);
  return squad.map((p,i)=>({p,prob:C.pCardFromLambda(C.cardLambda(p._y90,Math.max(0,w[i])*90,{ref:fac,opponent:opp,ban:C.banRiskFactor(p.lyc,ROUND,code)}))||0})).sort((a,b)=>b.prob-a.prob);}
const out=[];
for(const fx0 of fixtures.filter(x=>x.r===ROUND&&x.st!=='FT')){
  const name=fx0.ref||REFOVR[fx0.h+'|'+fx0.a]||null;
  const hit=name?C.matchRefName(name,refs.map(r=>r.n)):null;const ref=hit?refs.find(r=>r.n===hit):null;
  const rf=ref?C.refCardFactor(ref,avgs,{}):1;const dy=der.has([fx0.h,fx0.a].sort().join('|'));const fac=rf*(dy?A.DERBY_BOOST_FOR(code):1);
  const mh=A.magnetFor(L,fixtures,fx0,fx0.a).value,ma=A.magnetFor(L,fixtures,fx0,fx0.h).value;
  const H=side(fx0.h,fac,mh),W=side(fx0.a,fac,ma);
  const m=C.teamCardMarkets(H.map(c=>c.prob),W.map(c=>c.prob),[3.5,4.5]);
  out.push([m.expected,`${fx0.d.slice(5,16)} ${fx0.h} v ${fx0.a}${dy?' DERBY':''} | ref ${name||'-'}${name&&!ref?' (NO RECORD)':''} x${rf.toFixed(2)}${ref?` (${ref.matches}g, ${ref.ypg} ypg)`:''} | exp ${m.expected.toFixed(2)} o3.5 ${(m.over[3.5]*100).toFixed(0)}% o4.5 ${(m.over[4.5]*100).toFixed(0)}%`
   +`\n   top: ${[...H,...W].sort((a,b)=>b.prob-a.prob).slice(0,4).map(c=>`${c.p.c} ${c.p.n} ${(c.prob*100).toFixed(0)}%`).join(', ')}`]);
}
out.sort((a,b)=>b[0]-a[0]).forEach(o=>console.log(o[1]));
