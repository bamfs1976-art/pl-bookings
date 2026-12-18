const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:8769/_cardtest.html', { waitUntil: 'networkidle' });
  const rows = [
    { code: 'PL', home: 'CHE', away: 'AVL', homeName: 'Chelsea', awayName: 'Aston Villa', when: 'Mon 21 Dec, 20:00', ref: 'John Brooks', exp: 4.78, o35: 0.74, refDriven: true, refFactor: 1.15,
      picks: [{ name: 'M. Cash', prob: 0.43 }, { name: 'João Gomes', prob: 0.37 }, { name: 'M. Caicedo', prob: 0.31 }] },
    { code: 'LL', home: 'VAL', away: 'ESP', homeName: 'Valencia', awayName: 'Espanyol', when: 'Sat 19 Dec, 15:15', ref: null, exp: 4.64, o35: 0.70,
      picks: [{ name: 'G. Rodríguez', prob: 0.29 }, { name: 'Pepelu', prob: 0.24 }, { name: 'Roger Hinojo', prob: 0.23 }] },
    { code: 'LL', home: 'SEV', away: 'RAC', homeName: 'Sevilla', awayName: 'Racing Santander', when: 'Sat 19 Dec, 13:00', ref: null, exp: 4.62, o35: 0.70,
      picks: [{ name: 'Álvaro Mantilla', prob: 0.37 }, { name: 'Jorge Salinas', prob: 0.25 }, { name: 'Pablo Ramón', prob: 0.24 }] },
    { code: 'LL', home: 'OSA', away: 'VIL', homeName: 'Osasuna', awayName: 'Villarreal', when: 'Sat 19 Dec, 17:30', ref: null, exp: 4.36, o35: 0.65,
      picks: [{ name: 'Catena', prob: 0.22 }, { name: 'Moncayola', prob: 0.22 }, { name: 'Renato Veiga', prob: 0.19 }] },
    { code: 'LL', home: 'DEP', away: 'RMA', homeName: 'Deportivo', awayName: 'Real Madrid', when: 'Sun 20 Dec, 20:00', ref: null, exp: 4.27, o35: 0.64,
      picks: [{ name: 'G. Quagliata', prob: 0.25 }, { name: 'I. Konaté', prob: 0.22 }, { name: 'Dani Barcia', prob: 0.22 }] },
    { code: 'PL', home: 'BHA', away: 'IPS', homeName: 'Brighton', awayName: 'Ipswich', when: 'Sun 20 Dec, 14:00', ref: 'Adam Herczeg', exp: 4.10, o35: 0.61,
      picks: [{ name: 'José María Andrés', prob: 0.34 }, { name: 'P. Struijk', prob: 0.31 }, { name: 'O. Boscagli', prob: 0.31 }] }
  ];
  const spec = { title: 'Strongest card games', subtitle: 'Weekend 19-21 Dec · Premier League and La Liga · most cards expected first', rows,
    note: 'Research, not advice · PL on predicted XIs (18 Dec), La Liga on usual minutes' };
  const b64 = await p.evaluate(async (spec) => {
    const blob = await window.PLDShare.strongestCard(spec);
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (const c of buf) s += String.fromCharCode(c); return btoa(s);
  }, spec);
  fs.writeFileSync(process.argv[2], Buffer.from(b64, 'base64'));
  console.log('written', fs.statSync(process.argv[2]).size, 'errors', errs);
  await b.close();
})();
