#!/usr/bin/env node
/* The "Share strongest games" card on the home page: `node scripts/check-strongest.mjs`.
 *
 * The card is a picture of the page, so it must print the page's numbers:
 *   1. the rows come from the page's own priced fixtures (p.m.expected,
 *      p.m.over[3.5], the candidates list the rows print less anybody OUT, p.factor), and
 *      the choosing is PLDCore.strongestGames, which tests/test-core.mjs pins;
 *   2. the referee-driven tag uses the shared threshold and the card says why;
 *   3. the card carries the 18+ line (footer) and no tipping language;
 *   4. the button exists, is wired, hides without canvas, and the service
 *      worker precaches the drawing code.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const C = require('../assets/core.js');
const BANNED = /\b(tips?|tipster|locks?|banker|nailed|sure thing|guaranteed|value bets?|must[- ]bet|best bets?|stake|punt)\b/i;

const page = read('today.html');
const block = page.slice(page.indexOf('function strongestRows()'), page.indexOf('function shareStrongest('));
assert.ok(block.length > 200, 'the home page has no strongest-games builder');
assert.ok(/exp: p\.m\.expected/.test(block) && /o35: p\.m\.over \? p\.m\.over\[3\.5\]/.test(block),
  'the card does not take expected cards and over 3.5 from the page\'s own prices');
assert.ok(/candidates\(p, false, true\)\.slice\(0, 3\)/.test(block), 'the card\'s picks are not the ones the rows print, without anybody marked OUT');
assert.ok(/refFactor: p\.factor/.test(block), 'the referee tag does not read the factor the price used');
assert.ok(/C\.strongestGames\(strongestRows\(\)/.test(block), 'the card chooses its games itself instead of PLDCore');
assert.ok(/C\.kickoffTbc\(L\.fixtures\)/.test(block) && /time TBC/.test(block),
  'the card prints a placeholder kick-off time as if it were scheduled');
assert.ok(/C\.STRONGEST_REF_FLAG/.test(block), 'the referee note restates the threshold instead of using the shared one');
assert.ok(!BANNED.test(block.replace(/\/\*[\s\S]*?\*\//g, '')), 'the card\'s wording uses tipping language');

assert.ok(/id="strongBtn"/.test(page) && /shareStrongest\(\$\('#strongBtn'\)\)/.test(page), 'the button is missing or unwired');
assert.ok(/\$\('#strongBtn'\)\.hidden = true;/.test(page), 'a browser without canvas still sees a button that cannot work');

const share = read('assets/share.js');
const card = share.slice(share.indexOf('function strongestCard('), share.indexOf('root.PLDShare = {'));
assert.ok(/footer\(x, th,/.test(card), 'the card has no footer, so no 18+ line');
assert.ok(/18\+ · begambleaware\.org/.test(share), 'the shared footer lost its 18+ line');
assert.ok(/REFEREE-DRIVEN/.test(card) && /r\.refDriven/.test(card), 'the card does not show the referee-driven tag');
assert.ok(!BANNED.test(card.replace(/\/\*[\s\S]*?\*\//g, '')), 'the card drawing uses tipping language');
assert.ok(/strongestCard: strongestCard/.test(share), 'PLDShare does not export the card');
assert.ok(read('sw.js').includes("'/assets/share.js'"), 'the service worker does not precache the card');
assert.equal(C.STRONGEST_REF_FLAG, 1.15);

console.log(`check-strongest OK: the card takes the home page's own prices, chooses through PLDCore.strongestGames `
  + `(${C.STRONGEST_DAYS} days, top ${C.STRONGEST_LIMIT}, referee-driven at x${C.STRONGEST_REF_FLAG}), carries the 18+ line `
  + 'and no tipping language, and the button is wired and hides without canvas');
