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

// Who is coming, and what the tenant reports about it.
const people = repo.repairPeople(m);
t('staff to choose from, each with their own ID', people.length > 1 && new Set(people.map((p) => p.staffId)).size === people.length && people.every((p) => p.staffId));
const given = await repo.updateMaintenance(m.id, { assigneeId: people[0].id });
t('given to someone on the team', given.vendor === people[0].name && given.assigneeId === people[0].id);
m.visitReply = reply({ answer: 'enter' });
t('a new day alone keeps the answer on record', (await repo.updateMaintenance(m.id, { scheduledFor: '2027-01-04' })).visitReply?.answer === 'enter');
t('someone else is going: permission to enter is gone', (await repo.updateMaintenance(m.id, { assigneeId: people[1].id })).visitReply === null);
t('a contractor needs a name', await repo.updateMaintenance(m.id, { assigneeId: 'contractor', vendor: ' ' }).then(() => false, () => true));
t('someone not on the team is refused', await repo.updateMaintenance(m.id, { assigneeId: 'mem-nobody' }).then(() => false, () => true));
m.visitReports = [{ id: 'r1', kind: 'mismatch', forDay: '2027-01-04', forTime: '', who: 'Ama', staffId: 'ST-1', note: '', at: '2027-01-04T10:00:00.000Z', handledAt: null }];
const bell = async () => (await repo.listNotifications(m.organisationId)).some((n) => n.id === 'ntf-visitreport-r1' && n.kind === 'danger');
t('the office is warned, until it is dealt with', await bell() && Boolean((await repo.updateMaintenance(m.id, { reportsHandled: true })).visitReports[0].handledAt) && !(await bell()));
const one = db.team.find((x) => x.organisationId === m.organisationId && x.role !== 'owner');
const other = db.team.find((x) => x.organisationId === m.organisationId && x.id !== one.id);
t('two people can’t share a staff ID', await repo.updateMember(one.id, { ...one, staffId: other.staffId.toLowerCase() }).then(() => false, (e) => e.field === 'staffId'));
t('the office can use its own', (await repo.updateMember(one.id, { ...one, staffId: ' hq/14 ' })).staffId === 'HQ/14');
