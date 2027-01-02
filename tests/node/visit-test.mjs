// js/utils/visit.js: whether a tenant's answer still counts for the planned
// visit; and the office moving the visit to the day they asked for.
const P = process.argv[2];
const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : JSON.stringify(extra));
const { replyState, visitWhen } = await import(P + '/js/utils/visit.js');
const { db } = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const reply = (o = {}) => ({ answer: 'change', forDay: '2027-01-03', forTime: '', day: '2027-01-05', time: 'morning', note: '', at: '2027-01-02T16:00:00.000Z', ...o });
t('no answer, or no day planned', replyState({ scheduledFor: '2027-01-03' }) === null && replyState({ scheduledFor: null, visitReply: reply() }) === null);
t('about the planned day', replyState({ scheduledFor: '2027-01-03', visitReply: reply() }) === 'current');
t('moved to what they asked for', replyState({ scheduledFor: '2027-01-05', visitTime: 'morning', visitReply: reply() }) === 'agreed');
t('right day, wrong time: ask again', replyState({ scheduledFor: '2027-01-05', visitTime: 'evening', visitReply: reply() }) === null);
t('any time suited them', replyState({ scheduledFor: '2027-01-05', visitTime: 'evening', visitReply: reply({ time: '' }) }) === 'agreed');
t('permission to enter never carries over to another day', replyState({ scheduledFor: '2027-01-09', visitReply: reply({ answer: 'enter', day: '', time: '' }) }) === null);
t('reads well', visitWhen('2027-01-03', 'morning') === '3 January 2027, in the morning' && visitWhen('2027-01-03', '') === '3 January 2027' && visitWhen(null) === '');

const m = db.maintenance.find((x) => x.status !== 'resolved' && x.unitId);
Object.assign(m, { reportedByTenant: 'x', scheduledFor: '2027-01-03', visitReply: reply() });
t('the office is notified', (await repo.listNotifications(m.organisationId)).some((n) => n.id.startsWith(`ntf-visit-${m.id}`) && /asks for 5 January 2027, in the morning/.test(n.title)));
const moved = await repo.updateMaintenance(m.id, { scheduledFor: '2027-01-05', visitTime: 'morning' });
t('moving the visit keeps the answer, and settles it', moved.visitTime === 'morning' && replyState(moved) === 'agreed' && !(await repo.listNotifications(m.organisationId)).some((n) => n.id.startsWith(`ntf-visit-${m.id}`)));
t('made-up times refused', await repo.updateMaintenance(m.id, { visitTime: 'midnight' }).then(() => false, () => true));
t('no day, no time', (await repo.updateMaintenance(m.id, { scheduledFor: null })).visitTime === '');
