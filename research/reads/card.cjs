const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:8769/_cardtest.html', { waitUntil: 'networkidle' });
  const rows = [
    { code: 'PL', home: 'CHE', away: 'AVL', homeName: 'Chelsea', awayName: 'Aston Villa', when: 'Mon 21 Dec, 20:00', ref: 'John Brooks', exp: 4.89, o35: 0.76, refDriven: true, refFactor: 1.15,
      picks: [{ name: 'M. Cash', prob: 0.43 }, { name: 'João Gomes', prob: 0.37 }, { name: 'M. Caicedo', prob: 0.31 }] },
    { code: 'LL', home: 'SEV', away: 'RAC', homeName: 'Sevilla', awayName: 'Racing Santander', when: 'Sat 19 Dec, 13:00', ref: null, exp: 4.58, o35: 0.70,
      picks: [{ name: 'Álvaro Mantilla', prob: 0.37 }, { name: 'Isaac', prob: 0.28 }, { name: 'Jorge Salinas', prob: 0.25 }] },
    { code: 'LL', home: 'VAL', away: 'ESP', homeName: 'Valencia', awayName: 'Espanyol', when: 'Sat 19 Dec, 15:15', ref: null, exp: 4.51, o35: 0.68,
      picks: [{ name: 'G. Rodríguez', prob: 0.31 }, { name: 'Pepelu', prob: 0.25 }, { name: 'Pablo Maffeo', prob: 0.24 }] },
    { code: 'LL', home: 'OSA', away: 'VIL', homeName: 'Osasuna', awayName: 'Villarreal', when: 'Sat 19 Dec, 17:30', ref: null, exp: 4.34, o35: 0.65,
      picks: [{ name: 'Catena', prob: 0.22 }, { name: 'Moncayola', prob: 0.22 }, { name: 'Renato Veiga', prob: 0.19 }] },
    { code: 'PL', home: 'MCI', away: 'HUL', homeName: 'Man City', awayName: 'Hull', when: 'Sat 19 Dec, 15:00', ref: 'Simon Hooper', exp: 4.20, o35: 0.64,
      picks: [{ name: 'M. Crooks', prob: 0.55 }, { name: 'L. Gourna-Douath', prob: 0.41 }, { name: 'B. Norton-Cuffy', prob: 0.39 }] },
    { code: 'LL', home: 'DEP', away: 'RMA', homeName: 'Deportivo', awayName: 'Real Madrid', when: 'Sun 20 Dec, 20:00', ref: null, exp: 4.15, o35: 0.61,
      picks: [{ name: 'G. Quagliata', prob: 0.25 }, { name: 'I. Konaté', prob: 0.25 }, { name: 'Dani Barcia', prob: 0.22 }] }
  ];
  const spec = { title: 'Strongest card games', subtitle: 'Weekend 19-21 Dec · Premier League and La Liga · most cards expected first', rows,
    note: 'Research, not advice · PL on predicted XIs (18 Dec, 17:34), La Liga on usual minutes' };
  const b64 = await p.evaluate(async (spec) => {
    const blob = await window.PLDShare.strongestCard(spec);
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const c of buf) s += String.fromCharCode(c); return btoa(s);
  }, spec);
  fs.writeFileSync(process.argv[2], Buffer.from(b64, 'base64'));
  console.log('written', fs.statSync(process.argv[2]).size, 'errors', errs);
  await b.close();
})();
