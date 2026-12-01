import { randomUUID } from 'node:crypto';
import type { HostedAuthorization } from './repository.js';

type TransactionStatus = { status: 'missing' } | { status: 'expired' } | { status: 'pending'; transaction: HostedAuthorization };
type TransactionReader = { getAuthorizationTransactionStatus(id: string): Promise<TransactionStatus> };
type Failure = { reason: string; status: number; title: string; message: string };
const allowedEvents = new Set(['missing_transaction', 'invalid_transaction', 'unavailable_transaction', 'expired_transaction', 'wrong_resource', 'lookup_failed', 'approval_opened', 'sign_in_required', 'csrf_rejected', 'hosting_required', 'callback_issued', 'consent_failed']);

// Deliberately accept no request, user, client, URL, or error objects. Diagnostics
// must never serialize credentials, authorization codes, state, or cookies.
export function createOAuthDiagnostic(phase: 'approval' | 'consent') {
  const requestId = randomUUID();
  return {
    requestId,
    record(event: string): void {
      if (!allowedEvents.has(event)) return;
      try {
        console.error(JSON.stringify({ event: 'oauth_authorization', phase, outcome: event, requestId, at: new Date().toISOString() }));
      } catch { /* Logging must not interrupt authorization. */ }
    },
  };
}

export async function readAuthorizationTransaction(repository: TransactionReader, input: unknown, resource: string): Promise<{ transaction: HostedAuthorization } | Failure> {
  if (input === undefined || input === null || input === '') return {
    reason: 'missing_transaction', status: 400, title: 'Authorization request incomplete',
    message: 'The connection request identifier is missing. Return to your MCP client and start its connection flow.',
  };
  if (typeof input !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input)) return {
    reason: 'invalid_transaction', status: 400, title: 'Authorization request invalid',
    message: 'The connection request identifier is not valid. Open the complete authorization link supplied by your MCP client.',
  };
  let result: TransactionStatus;
  try { result = await repository.getAuthorizationTransactionStatus(input); }
  catch { return {
    reason: 'lookup_failed', status: 503, title: 'Authorization temporarily unavailable',
    message: 'The server could not check this connection request. Try again shortly or give the reference below to support.',
  }; }
  if (result.status === 'missing') return {
    reason: 'unavailable_transaction', status: 409, title: 'Authorization request unavailable',
    message: 'This request is no longer available. It may already have been submitted. Check the result in your MCP client; if it is not connected, start a new connection.',
  };
  if (result.status === 'expired') return {
    reason: 'expired_transaction', status: 410, title: 'Authorization request expired',
    message: 'This connection request has passed its 10-minute time limit. Start a new connection from your MCP client.',
  };
  if (result.transaction.resource !== resource) return {
    reason: 'wrong_resource', status: 400, title: 'Wrong connector authorization request',
    message: 'This request belongs to a different connector. Return to your MCP client and start the connection for this service.',
  };
  return { transaction: result.transaction };
}
