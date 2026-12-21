// Tests for the MCP connector (netlify/lib/mcp.js, netlify/lib/desk.mjs,
// netlify/lib/record.mjs, netlify/functions/mcp.mjs) — run with:
//   node tests/test-mcp.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let passed = 0;
async function t(name, fn) {
  await fn();
  passed++;
  console.log('  ok - ' + name);
}

/* ---- protocol ---- */
console.log('protocol');
const P = require('../netlify/lib/mcp.js');
const SERVER = { name: 'test', title: 'Test', version: '0', instructions: 'x' };
const TOOLS = [{ name: 'echo', description: 'e', inputSchema: { type: 'object' }, run: (a) => ({ a }) }];
const call = (msg) => P.handleBody(JSON.stringify(msg), SERVER, TOOLS);

await t('protocol: initialize echoes a supported version', async () => {
  const r = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.protocolVersion, '2025-03-26');
});
await t('protocol: unknown method is -32601', async () => {
  const r = await call({ jsonrpc: '2.0', id: 2, method: 'nope' });
  assert.equal(r.body.error.code, -32601);
});
await t('protocol: invalid JSON is -32700, never 500', async () => {
  const r = await P.handleBody('{not json', SERVER, TOOLS);
  assert.ok(r.status === 200 || r.status === 400);
  assert.equal(r.body.error.code, -32700);
});
await t('protocol: tools/list returns the tools passed in', async () => {
  const r = await call({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.deepEqual(r.body.result.tools.map((x) => x.name), ['echo']);
});

console.log(`\n${passed} tests passed`);
