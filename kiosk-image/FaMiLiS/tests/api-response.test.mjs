import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/api.ts', import.meta.url), 'utf8')
  .replace('import { getApiBase } from "../apiConfig";', 'const getApiBase = () => "";');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function client(response) {
  const context = { exports: {}, Headers, fetch: async () => response,
    localStorage: { getItem: () => null, removeItem: () => {} },
    window: { location: { pathname: '/', assign: () => {} } } };
  vm.runInNewContext(compiled, context);
  return context.exports;
}

test('plain text gateway outage produces actionable message', async () => {
  for (const status of [502, 503, 504]) {
    const api = client(new Response('no available server', { status }));
    await assert.rejects(api.apiFetch('/api/testing-rooms?status=active'), /server is temporarily unavailable/);
  }
});
test('JSON API errors remain available to callers', async () => {
  const response = Response.json({ ok: false, error: 'Room is inactive.' }, { status: 409 });
  const result = await client(response).apiFetch('/api/testing-rooms');
  assert.equal(result, response);
  assert.equal((await result.json()).error, 'Room is inactive.');
});
test('successful room status response remains unchanged', async () => {
  const response = Response.json({ ok: true, rooms: [] });
  assert.equal(await client(response).apiFetch('/api/testing-rooms'), response);
});
