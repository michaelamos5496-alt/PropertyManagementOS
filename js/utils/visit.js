/**
 * A repair visit: when it is, and what the tenant answered (migration 0032).
 * Shared by the dashboard and the tenant portal. On a maintenance request:
 *   scheduledFor  the day, or null
 *   visitTime     '' | 'morning' | 'afternoon' | 'evening'
 *   visitReply    { answer: 'home' | 'enter' | 'change', forDay, forTime,
 *                   day, time, note, at }, written only by the tenant
 */
export const VISIT_TIMES = { '': 'Any time', morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const TIME_TEXT = { morning: 'in the morning', afternoon: 'in the afternoon', evening: 'in the evening' };
const long = (day) => new Date(`${day.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** "3 January 2027, in the morning" */
export const visitWhen = (day, time) => (day ? `${long(day)}${TIME_TEXT[time] ? `, ${TIME_TEXT[time]}` : ''}` : '');

/**
 * Where the tenant's answer stands. 'current': about the visit as planned now.
 * 'agreed': the office moved the visit to what they asked for. null: no answer
 * yet, or it was about an earlier plan, so it no longer counts.
 */
export function replyState(m) {
  const r = m.visitReply;
  const day = m.scheduledFor?.slice(0, 10);
  if (!r || !day) return null;
  const time = m.visitTime || '';
  if (r.forDay === day && (r.forTime || '') === time) return 'current';
  return r.answer === 'change' && r.day === day && (!r.time || r.time === time) ? 'agreed' : null;
}
