import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
const require=createRequire(import.meta.url);
const C=require('/home/user/pl-bookings/assets/core.js');
const A=await import('/home/user/pl-bookings/scripts/accas.mjs');
const LU=JSON.parse(readFileSync(process.argv[2],'utf8')); const ROUND=+process.argv[3];
const L=A.LEAGUES.find(l=>l.code==='PL');
const d=A.loadConsts(L.data,[L.players,'REFS']),f=A.loadConsts(L.fixtures,[L.fx]);
const players=d[L.players],refs=d.REFS||[],fixtures=f[L.fx];
const pr=A.priors(players);for(const p of players)p._y90=A.shrunk(p,pr);
const avgs=A.leagueAverages(refs);const der=A.derbySet('PL');
const fold=(x)=>x.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/ı/g,'i').replace(/[.]/g,'').trim();
function one(n,squad){let hit=C.matchSquadName?C.matchSquadName(n,squad):null;if(hit)return hit;const s=fold(n);
  let c=squad.filter(q=>fold(q)===s);if(c.length===1)return c[0];
  const last=s.split(' ').pop();c=squad.filter(q=>{const t=fold(q).split(' ');return t.includes(s)||(s.split(' ').length>1&&t[t.length-1]===last&&t[0][0]===s[0]);});
  if(c.length===1)return c[0];c=squad.filter(q=>fold(q).split(' ').includes(last));return c.length===1?c[0]:null;}
function resolve(club){const squad=players.filter(p=>p.c===club).map(p=>p.n);const roles={},miss=[];
  for(const n of LU[club].xi){const h=one(n,squad);if(!h||roles[h])miss.push(n);else roles[h]='start';}
  for(const n of LU[club].bench){const h=one(n,squad);if(h&&!roles[h])roles[h]='sub';}
  return {roles,miss};}
function side(club,fac,opp,roles){const squad=players.filter(p=>p.c===club&&p._y90!=null);
  const w=roles?C.xiWeights(squad.map(p=>roles[p.n]||null)):C.minuteWeights(squad.map(p=>p.min),11);
  return squad.map((p,i)=>({p,prob:C.pCardFromLambda(C.cardLambda(p._y90,Math.max(0,w[i])*90,{ref:fac,opponent:opp,ban:C.banRiskFactor(p.lyc,ROUND,'PL')}))||0})).sort((a,b)=>b.prob-a.prob);}
const out=[];
const REFOVR={'CHE|AVL':'John Brooks','LEE|FUL':'Peter Bankes','LIV|TOT':'Chris Kavanagh','BRE|NEW':'Thomas Bramall','BOU|COV':'Craig Pawson','MCI|HUL':'Simon Hooper',
  /* round 17, from the owner's screenshots of Statz and The Card Bettors posts, 25 Dec (not an official list) */
  'NEW|MCI':'Stuart Attwell','FUL|BHA':'Thomas Kirk','EVE|SUN':'Tony Harrington','COV|CHE':'Farai Hallam','MUN|NFO':'Andy Madley','CRY|ARS':'Paul Tierney','HUL|LIV':'Darren England','IPS|BRE':'Craig Pawson','TOT|BOU':'Samuel Barrott','AVL|LEE':'Robert Jones'};for(const fx0 of fixtures.filter(x=>x.r===ROUND&&x.st!=='FT')){const fx=Object.assign({},fx0,{ref:fx0.ref||REFOVR[fx0.h+'|'+fx0.a]||null});
  const hit=fx.ref?C.matchRefName(fx.ref,refs.map(r=>r.n)):null;const ref=hit?refs.find(r=>r.n===hit):null;
  const rf=ref?C.refCardFactor(ref,avgs,{}):1;const dy=der.has([fx.h,fx.a].sort().join('|'));const fac=rf*(dy?A.DERBY_BOOST_FOR('PL'):1);
  const mh=A.magnetFor(L,fixtures,fx,fx.a).value,ma=A.magnetFor(L,fixtures,fx,fx.h).value;
  const rh=resolve(fx.h),ra=resolve(fx.a);
  const H=side(fx.h,fac,mh,rh.roles),W=side(fx.a,fac,ma,ra.roles);
  const m=C.teamCardMarkets(H.map(c=>c.prob),W.map(c=>c.prob),[3.5,4.5]);
  out.push([m.expected,`${fx.d.slice(5,16)} ${fx.h} v ${fx.a}${dy?' DERBY':''} | ref ${fx.ref||'-'} x${rf.toFixed(2)} | mag ${fx.h} x${mh.toFixed(2)} ${fx.a} x${ma.toFixed(2)} | exp ${m.expected.toFixed(2)} (${m.expectedHome.toFixed(2)}-${m.expectedAway.toFixed(2)}) o3.5 ${(m.over[3.5]*100).toFixed(0)}% o4.5 ${(m.over[4.5]*100).toFixed(0)}%`
   +(rh.miss.length||ra.miss.length?`\n   UNMATCHED ${fx.h}:${rh.miss.join(',')} ${fx.a}:${ra.miss.join(',')}`:'')
   +`\n   top: ${[...H,...W].sort((a,b)=>b.prob-a.prob).slice(0,5).map(c=>`${c.p.c} ${c.p.n} ${(c.prob*100).toFixed(0)}%`).join(', ')}`]);
}
out.sort((a,b)=>b[0]-a[0]).forEach(o=>console.log(o[1]));
