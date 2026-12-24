const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:8769/_cardtest.html', { waitUntil: 'networkidle' });
  const rows = [
    { code: 'PL', home: 'AVL', away: 'LEE', homeName: 'Aston Villa', awayName: 'Leeds', when: 'Sat 26 Dec, 12:30', ref: null, exp: 4.20, o35: 0.63,
      picks: [{ name: 'M. Cash', prob: 0.27 }, { name: 'S. Longstaff', prob: 0.25 }, { name: 'J. Bogle', prob: 0.24 }] },
    { code: 'PL', home: 'HUL', away: 'LIV', homeName: 'Hull', awayName: 'Liverpool', when: 'Sat 26 Dec, 17:30', ref: null, exp: 4.18, o35: 0.63,
      picks: [{ name: 'M. Crooks', prob: 0.39 }, { name: 'B. Norton-Cuffy', prob: 0.26 }, { name: 'L. Gourna-Douath', prob: 0.26 }] },
    { code: 'PL', home: 'EVE', away: 'SUN', homeName: 'Everton', awayName: 'Sunderland', when: 'Sat 26 Dec, 15:00', ref: null, exp: 4.09, o35: 0.61,
      picks: [{ name: 'H. Diarra', prob: 0.25 }, { name: 'N. Angulo', prob: 0.23 }, { name: 'J. Grealish', prob: 0.22 }] },
    { code: 'PL', home: 'IPS', away: 'BRE', homeName: 'Ipswich', awayName: 'Brentford', when: 'Sat 26 Dec, 15:00', ref: null, exp: 4.04, o35: 0.59,
      picks: [{ name: 'V. Janelt', prob: 0.24 }, { name: 'Z. Flemming', prob: 0.23 }, { name: 'K. Ajer', prob: 0.22 }] },
    { code: 'PL', home: 'COV', away: 'CHE', homeName: 'Coventry', awayName: 'Chelsea', when: 'Sun 27 Dec, 14:00', ref: null, exp: 4.04, o35: 0.59,
      picks: [{ name: 'M. Caicedo', prob: 0.27 }, { name: 'C. Yirenkyi', prob: 0.27 }, { name: 'G. Hamer', prob: 0.27 }] },
    { code: 'PL', home: 'NEW', away: 'MCI', homeName: 'Newcastle', awayName: 'Man City', when: 'Sat 26 Dec, 20:00', ref: null, exp: 4.02, o35: 0.59,
      picks: [{ name: 'Joelinton', prob: 0.41 }, { name: 'Nico González', prob: 0.32 }, { name: 'E. Anderson', prob: 0.24 }] }
  ];
  const spec = { title: 'Strongest card games', subtitle: 'Boxing Day round 26-27 Dec · Premier League · most cards expected first', rows,
    note: 'Research, not advice · predicted XIs (24 Dec) · no referees named yet, priced at the league average' };
  const b64 = await p.evaluate(async (spec) => {
    const blob = await window.PLDShare.strongestCard(spec);
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const c of buf) s += String.fromCharCode(c); return btoa(s);
  }, spec);
  fs.writeFileSync(process.argv[2], Buffer.from(b64, 'base64'));
  console.log('written', fs.statSync(process.argv[2]).size, 'errors', errs);
  await b.close();
})();
