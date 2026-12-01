import assert from 'node:assert/strict';
import { createOAuthDiagnostic, readAuthorizationTransaction } from '../src/hosted/oauth-diagnostics.js';
import type { HostedAuthorization } from '../src/hosted/repository.js';

const id = 'a17745ea-12c2-4f37-974b-1a07e75c2fa6';
const resource = 'https://connector.example.test/mcp';
const transaction: HostedAuthorization = { id, userId: '', clientId: 'client-test', redirectUri: 'https://client.example.test/callback', codeChallenge: 'challenge-test', resource, scopes: ['accounts:read'], state: 'STATE_SECRET' };
let checks = 0;
let reads = 0;
const pending = { async getAuthorizationTransactionStatus() { reads++; return { status: 'pending' as const, transaction }; } };

for (const input of [undefined, null, '', [], [id], { tx: id }, 17, 'invalid\nPASSWORD_SECRET']) {
  const before = reads;
  const result = await readAuthorizationTransaction(pending, input, resource);
  assert('reason' in result);
  assert.equal(result.status, 400);
  assert.equal(reads, before, 'Malformed identifiers must not query persisted authorization state');
  assert(!JSON.stringify(result).includes('PASSWORD_SECRET'));
  checks++;
}
const valid = await readAuthorizationTransaction(pending, id, resource);
assert('transaction' in valid);
assert.equal(valid.transaction, transaction);
checks++;

for (const [state, expected] of [['missing', 409], ['expired', 410]] as const) {
  const result = await readAuthorizationTransaction({ async getAuthorizationTransactionStatus() { return { status: state }; } }, id, resource);
  assert('reason' in result);
  assert.equal(result.status, expected);
  if (state === 'missing') {
    assert(!result.title.includes('expired'));
    assert(result.message.includes('may already'));
  }
  checks++;
}
const wrong = await readAuthorizationTransaction(pending, id, resource + '/other');
assert('reason' in wrong);
assert.equal(wrong.reason, 'wrong_resource');
checks++;

const unavailable = await readAuthorizationTransaction({ async getAuthorizationTransactionStatus(): Promise<never> { throw new Error('postgres://USER:PASSWORD_SECRET@private/DATABASE'); } }, id, resource);
assert('reason' in unavailable);
assert.equal(unavailable.status, 503);
assert(!JSON.stringify(unavailable).includes('PASSWORD_SECRET'));
checks++;

const original = console.error;
const lines: string[] = [];
try {
  console.error = (...values: unknown[]) => { lines.push(values.join(' ')); };
  const diagnostic = createOAuthDiagnostic('consent');
  diagnostic.record('callback_issued');
  diagnostic.record('PASSWORD_SECRET\nSTATE_SECRET');
  assert.equal(lines.length, 1, 'Only allowlisted event names may be logged');
  const logged = JSON.parse(lines[0]!);
  assert.deepEqual(Object.keys(logged).sort(), ['at', 'event', 'outcome', 'phase', 'requestId']);
  assert.equal(logged.requestId, diagnostic.requestId);
  assert.equal(logged.outcome, 'callback_issued');
  assert(!lines.join('').includes('SECRET'));
  assert(!lines.join('').includes(id));
  checks++;
  console.error = () => { throw new Error('Log sink unavailable'); };
  assert.doesNotThrow(() => diagnostic.record('consent_failed'));
  checks++;
} finally { console.error = original; }

console.log(`OAuth diagnostics checks passed: ${checks}; truthful status, valid pending flow, secret redaction, and logging failure isolation.`);
