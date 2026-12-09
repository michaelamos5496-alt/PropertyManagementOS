/**
 * Audit trail — one place that writes it.
 *
 * Every important change (records created, edited, archived or deleted;
 * leases signed, renewed, ended or reinstated; payments recorded or reversed;
 * charges adjusted; expenses recorded or voided; deposit refunds and
 * deductions; team access changes) appends one entry here. Entries record:
 *
 *   organisationId   which company the record belongs to (data isolation)
 *   at               when (ISO timestamp)
 *   actorId          the team member who did it (null for system upkeep)
 *   actor            their name, for display
 *   actorRole        their role at the time
 *   channel          'app'        a person using FIE
 *                    'system'     automatic upkeep (e.g. rent falling due)
 *                    'assistant'  reserved for FIE Intelligence: an approved
 *                                 operation it carried out on a person's
 *                                 behalf (actorId is still that person)
 *   action           what happened, e.g. 'payment.recorded', 'tenant.updated'
 *   entity/entityId  the record type and id
 *   reference        the record's human reference (PAY-000123…)
 *   summary, reason  readable description and the reason given, if any
 *   changes          optional before/after details
 *
 * Never stored: passwords, sign-in tokens, or identity-document numbers and
 * similar personal details — see redact() below.
 *
 * With Supabase this becomes an insert into audit_log performed by the same
 * server-side function that makes the change (database/schema.sql).
 */

import { db, newId } from './demoDatabase.js';
import { actor, currentChannel } from './access.js';

const MAX_ENTRIES = 4000;

/** Fields whose values never enter the audit trail. */
const SENSITIVE = /pass(word)?|token|secret|api.?key|id.?number|national.?id|ghana.?card|passport|bank.?account|account.?number|pin\b|cvv|card.?number/i;

/** Copy of `changes` with sensitive values masked (keys kept, so the change is still visible). */
export function redact(value, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) out[key] = SENSITIVE.test(key) ? '[withheld]' : redact(v, depth + 1);
  return out;
}

/** Append to the audit trail (newest first). Returns the entry. */
export function audit({ organisationId, action, entity, entityId, reference = '', summary, reason = '', changes = null, channel = null }) {
  const member = actor();
  const via = channel || currentChannel();
  const entry = {
    id: newId('aud'),
    organisationId,
    at: new Date().toISOString(),
    actorId: via === 'system' ? null : member?.id || null,
    actor: via === 'system' ? 'FIE (automatic)' : member?.name || db.user?.name || 'FIE',
    actorRole: via === 'system' ? null : member?.role || null,
    channel: via,
    action,
    entity,
    entityId,
    reference,
    summary,
    ...(reason ? { reason } : {}),
    ...(changes ? { changes: redact(changes) } : {}),
  };
  db.auditLog ||= [];
  db.auditLog.unshift(entry);
  if (db.auditLog.length > MAX_ENTRIES) db.auditLog.length = MAX_ENTRIES;
  return entry;
}
