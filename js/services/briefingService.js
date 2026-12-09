/**
 * The Overview briefing: what needs attention now, the few figures that say
 * how the portfolio is doing (each with something to compare it to), and
 * what is coming up in the next 30 days.
 *
 * Everything follows the signed-in member's role and properties: lists come
 * through ofOrg / liveUnitsOfOrg (filtered by clearance), and money, leases
 * and maintenance items appear only for roles that can open those areas.
 */

import { db, byId, latency, clone } from './demoDatabase.js';
import { ofOrg, liveUnitsOfOrg, activePropertiesOf } from './relations.js';
import { can } from './access.js';
import { chargeState } from './ledger.js';
import { leaseStatus, isCurrentLease, leaseLastDay, occupancyOf, monthlyRentOf } from './metrics.js';
import { fromMinor, sumMinor, toMinor } from '../utils/money.js';
import { ymd, addDays } from '../utils/dates.js';

const DAY = 86400000;
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / DAY);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

/** Unpaid, overdue rent per tenant as of a day (payments dated after it don't count yet). */
function overdueAsOf(charges, day, now) {
  const paidOn = new Map(db.payments.filter((p) => p.status === 'confirmed').map((p) => [p.id, p.paidOn]));
  const paidBy = new Map();
  for (const a of db.allocations) {
    const when = paidOn.get(a.paymentId);
    if (when && when <= day) paidBy.set(a.chargeId, (paidBy.get(a.chargeId) || 0) + a.amountMinor);
  }
  const byTenant = new Map();
  for (const c of charges) {
    if (c.dueDate >= day) continue;
    if (c.cancelledAt && c.cancelledAt.slice(0, 10) <= day) continue;
    const owed = chargeState(c, now).effectiveMinor - (paidBy.get(c.id) || 0);
    if (owed <= 0) continue;
    const row = byTenant.get(c.tenantId) || { minor: 0, oldest: c.dueDate };
    row.minor += owed;
    if (c.dueDate < row.oldest) row.oldest = c.dueDate;
    byTenant.set(c.tenantId, row);
  }
  return byTenant;
}

/** Units occupied on a day: a lease current on that day. */
function occupiedOn(units, leases, day) {
  const at = new Date(`${day}T12:00:00`);
  const ids = new Set(units.map((u) => u.id));
  return new Set(leases.filter((l) => ids.has(l.unitId) && isCurrentLease(l, at)).map((l) => l.unitId)).size;
}

export async function getBriefing(orgId) {
  await latency(80);
  const now = new Date();
  const today = ymd(now);
  const in30 = ymd(addDays(now, 30));
  const ago30 = ymd(addDays(now, -30));
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  const money = (minor) => fromMinor(minor, cur);

  const fin = can('finance');
  const seesLeases = can('leases');
  const seesTenants = can('tenants');
  const seesMaintenance = can('maintenance');

  const properties = activePropertiesOf(orgId);
  const units = liveUnitsOfOrg(orgId);
  const leases = ofOrg(db.leases, orgId);
  const charges = fin ? ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt || c.cancelledAt.slice(0, 10) > ago30) : [];
  const maintenance = seesMaintenance ? ofOrg(db.maintenance, orgId) : [];
  const open = maintenance.filter((m) => m.status !== 'resolved');
  const tenantName = (id) => byId(db.tenants, id)?.name || 'Tenant';
  const unitLabel = (id) => byId(db.units, id)?.label;
  const propertyName = (id) => byId(db.properties, id)?.name;

  const attention = [];

  /* ---- Money --------------------------------------------------------- */
  let overdueNow = new Map();
  if (fin) {
    overdueNow = overdueAsOf(charges.filter((c) => !c.cancelledAt), today, now);
    const rows = [...overdueNow.entries()].map(([tenantId, r]) => ({ tenantId, ...r, days: daysBetween(r.oldest, today) }));
    if (rows.length) {
      const total = rows.reduce((s, r) => s + r.minor, 0);
      const longOver = rows.filter((r) => r.days > 30);
      const worst = rows.sort((a, b) => b.minor - a.minor)[0];
      attention.push({
        id: 'overdue', module: 'finance', tone: longOver.length ? 'danger' : 'warning', icon: 'alert',
        title: `${plural(rows.length, 'tenant')} behind on rent`,
        figure: money(total), figureKind: 'money',
        detail: `${longOver.length ? `${longOver.length} of them more than 30 days late · ` : ''}largest: ${tenantName(worst.tenantId)}`,
        href: '#/arrears', action: 'Open arrears',
      });
    }
  }

  /* ---- Maintenance --------------------------------------------------- */
  if (seesMaintenance && open.length) {
    const pressing = open.filter((m) => m.priority === 'urgent' || m.priority === 'high')
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.reportedAt.localeCompare(b.reportedAt));
    if (pressing.length) {
      const first = pressing[0];
      const age = daysBetween(first.reportedAt.slice(0, 10), today);
      attention.push({
        id: 'urgent-maintenance', module: 'maintenance', tone: pressing.some((m) => m.priority === 'urgent') ? 'danger' : 'warning', icon: 'wrench',
        title: `${plural(pressing.length, 'urgent or high-priority repair')}`,
        detail: `${first.title} · ${propertyName(first.propertyId)}${first.unitId ? ` ${unitLabel(first.unitId)}` : ''} · ${age ? `open ${plural(age, 'day')}` : 'logged today'}`,
        href: first.unitId ? `#/properties/${first.propertyId}/units/${first.unitId}?issue=${first.id}` : `#/properties/${first.propertyId}?tab=maintenance&issue=${first.id}`,
        action: pressing.length > 1 ? 'Open the first' : 'Open it',
      });
    }
    const stale = open.filter((m) => daysBetween(m.reportedAt.slice(0, 10), today) > 14 && !pressing.includes(m));
    if (stale.length) {
      attention.push({
        id: 'stale-maintenance', module: 'maintenance', tone: 'warning', icon: 'clock',
        title: `${plural(stale.length, 'request')} open for more than 2 weeks`,
        detail: stale.slice(0, 2).map((m) => m.title).join(' · '),
        href: '#/maintenance?status=active', action: 'Review',
      });
    }
  }

  /* ---- Leases -------------------------------------------------------- */
  if (seesLeases || seesTenants) {
    const ending = leases.filter((l) => leaseStatus(l, now) === 'expiring' && !l.renewedToId && leaseLastDay(l) <= in30)
      .sort((a, b) => leaseLastDay(a).localeCompare(leaseLastDay(b)));
    if (ending.length && seesLeases) {
      const first = ending[0];
      attention.push({
        id: 'renewals', module: 'leases', tone: daysBetween(today, leaseLastDay(first)) <= 14 ? 'warning' : 'info', icon: 'lease',
        title: `${plural(ending.length, 'lease')} ending within 30 days, not renewed`,
        detail: `First: ${tenantName(first.tenantId)} · ${propertyName(first.propertyId)} ${unitLabel(first.unitId)} ends ${new Date(`${leaseLastDay(first)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
        href: '#/leases?filter=expiring', action: 'Renew or plan',
      });
    }
  }

  /* ---- Vacancies ----------------------------------------------------- */
  const vacant = units.filter((u) => u.status === 'vacant');
  if (vacant.length) {
    const lastEnd = (u) => leases.filter((l) => l.unitId === u.id && leaseLastDay(l) < today && leaseStatus(l, now) !== 'cancelled')
      .map(leaseLastDay).sort().at(-1) || null;
    const ages = vacant.map((u) => ({ u, since: lastEnd(u) })).map((x) => ({ ...x, days: x.since ? daysBetween(x.since, today) : null }));
    const long = ages.filter((x) => x.days != null && x.days > 60);
    const never = ages.filter((x) => x.days == null);
    const lost = sumMinor(vacant, (u) => toMinor(monthlyRentOf(u), cur));
    attention.push({
      id: 'vacant', module: 'properties', tone: long.length || never.length ? 'warning' : 'info', icon: 'door',
      title: `${plural(vacant.length, 'room or unit', 'rooms and units')} vacant`,
      figure: fin && lost ? money(lost) : null, figureKind: 'money', figureNote: fin && lost ? 'a month not earned' : '',
      detail: [long.length ? `${long.length} empty for over 60 days` : '', never.length ? `${never.length} never let` : ''].filter(Boolean).join(' · ') || 'all vacated in the last 60 days',
      href: '#/properties?view=vacant', action: 'See vacant units',
    });
  }
  const offMarket = units.filter((u) => u.status === 'maintenance');
  if (offMarket.length && seesMaintenance) {
    attention.push({
      id: 'off-market', module: 'maintenance', tone: 'info', icon: 'wrench',
      title: `${plural(offMarket.length, 'unit')} off the market for repairs`,
      detail: offMarket.slice(0, 3).map((u) => `${propertyName(u.propertyId)} ${u.label}`).join(' · '),
      href: '#/maintenance?status=active', action: 'See repairs',
    });
  }

  const order = { danger: 0, warning: 1, info: 2 };
  attention.sort((a, b) => order[a.tone] - order[b.tone]);

  /* ---- Key figures, each with a comparison ---------------------------- */
  const kpis = [];
  if (fin) {
    const monthStart = `${today.slice(0, 8)}01`;
    const dueSoFar = charges.filter((c) => !c.cancelledAt && c.dueDate >= monthStart && c.dueDate <= today).map((c) => chargeState(c, now));
    const expected = sumMinor(dueSoFar, (s) => s.effectiveMinor);
    const settled = sumMinor(dueSoFar, (s) => Math.min(s.paidMinor, s.effectiveMinor));
    const prevStart = ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const prevEnd = ymd(new Date(now.getFullYear(), now.getMonth(), 0));
    const prev = charges.filter((c) => !c.cancelledAt && c.dueDate >= prevStart && c.dueDate <= prevEnd).map((c) => chargeState(c, now));
    const prevRate = sumMinor(prev, (s) => s.effectiveMinor) ? sumMinor(prev, (s) => Math.min(s.paidMinor, s.effectiveMinor)) / sumMinor(prev, (s) => s.effectiveMinor) : null;
    const rate = expected ? settled / expected : null;
    kpis.push({
      id: 'collection', label: 'Rent collected this month', value: rate, kind: 'percent',
      note: expected ? '' : 'No rent due yet this month', moneyA: money(settled), moneyB: money(expected),
      compare: rate != null && prevRate != null ? { delta: rate - prevRate, text: `last month ${Math.round(prevRate * 100)}%`, goodWhenUp: true } : null,
      href: '#/finance',
    });
    const overdueTotal = [...overdueNow.values()].reduce((s, r) => s + r.minor, 0);
    const before = [...overdueAsOf(charges, ago30, now).values()].reduce((s, r) => s + r.minor, 0);
    kpis.push({
      id: 'arrears', label: 'Overdue rent', value: money(overdueTotal), kind: 'money',
      note: overdueNow.size ? `${plural(overdueNow.size, 'tenant')}` : 'Nobody is behind',
      compare: { delta: overdueTotal - before, deltaMoney: money(Math.abs(overdueTotal - before)), text: '30 days ago', goodWhenUp: false },
      href: '#/arrears',
    });
  }
  const occ = occupancyOf(units);
  const occupiedThen = occupiedOn(units, leases, ago30);
  const rateThen = units.length ? occupiedThen / units.length : 0;
  kpis.push({
    id: 'occupancy', label: 'Occupancy', value: occ.rate, kind: 'percent',
    note: `${occ.occupied} of ${plural(units.length, 'unit')} let`,
    compare: { delta: occ.rate - rateThen, text: `30 days ago ${Math.round(rateThen * 100)}%`, goodWhenUp: true },
    href: '#/properties',
  });
  if (seesMaintenance) {
    const opened = maintenance.filter((m) => m.reportedAt.slice(0, 10) > ago30).length;
    const resolved = maintenance.filter((m) => m.resolvedAt && m.resolvedAt.slice(0, 10) > ago30).length;
    kpis.push({
      id: 'maintenance', label: 'Open repairs', value: open.length, kind: 'count',
      note: `${opened} logged, ${resolved} fixed in 30 days`,
      compare: null,
      href: '#/maintenance?status=active',
    });
  }
  if (!fin) {
    kpis.push({ id: 'vacant', label: 'Vacant', value: vacant.length, kind: 'count', note: offMarket.length ? `${offMarket.length} off the market for repairs` : 'ready to let', compare: null, href: '#/properties?view=vacant' });
  }

  /* ---- Coming up in the next 30 days ---------------------------------- */
  const events = [];
  if (seesLeases || seesTenants) {
    for (const l of leases) {
      const st = leaseStatus(l, now);
      if (st === 'upcoming' && l.startDate <= in30) {
        events.push({ date: l.startDate, kind: 'move-in', icon: 'key', title: `${tenantName(l.tenantId)} moves in`, sub: `${propertyName(l.propertyId)} · ${unitLabel(l.unitId)}`, href: seesLeases ? `#/leases/${l.id}` : `#/tenants/${l.tenantId}` });
      }
      const last = leaseLastDay(l);
      if (['active', 'expiring', 'notice'].includes(st) && last >= today && last <= in30) {
        const renewing = Boolean(l.renewedToId);
        events.push({
          date: last, kind: renewing ? 'renewal' : 'move-out', icon: renewing ? 'refresh' : 'door',
          title: renewing ? `${tenantName(l.tenantId)}’s lease renews` : `${tenantName(l.tenantId)} ${st === 'notice' ? 'moves out (notice given)' : 'lease ends'}`,
          sub: `${propertyName(l.propertyId)} · ${unitLabel(l.unitId)}`,
          href: seesLeases ? `#/leases/${l.id}` : `#/tenants/${l.tenantId}`,
        });
      }
    }
  }
  if (seesMaintenance) {
    for (const m of open) {
      const day = m.scheduledFor?.slice(0, 10);
      if (day && day >= today && day <= in30) events.push({ date: day, kind: 'repair', icon: 'wrench', title: `Repair visit: ${m.title}`, sub: `${propertyName(m.propertyId)}${m.unitId ? ` · ${unitLabel(m.unitId)}` : ''}${m.vendor ? ` · ${m.vendor}` : ''}`, href: m.unitId ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}` : `#/properties/${m.propertyId}?tab=maintenance&issue=${m.id}` });
    }
  }
  if (fin) {
    const due = new Map();
    for (const c of charges) {
      if (c.cancelledAt || c.dueDate <= today || c.dueDate > in30) continue;
      const s = chargeState(c, now);
      if (!s.outstandingMinor) continue;
      const row = due.get(c.dueDate) || { n: 0, minor: 0 };
      row.n += 1;
      row.minor += s.outstandingMinor;
      due.set(c.dueDate, row);
    }
    // One line per week, so rent doesn't crowd out move-ins, move-outs and repairs.
    const weeks = new Map();
    for (const [date, r] of [...due.entries()].sort()) {
      const w = Math.floor((daysBetween(today, date) - 1) / 7);
      const row = weeks.get(w) || { date, last: date, n: 0, minor: 0 };
      row.n += r.n;
      row.minor += r.minor;
      row.last = date;
      weeks.set(w, row);
    }
    const short = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    for (const r of weeks.values()) {
      events.push({ date: r.date, kind: 'rent', icon: 'wallet', title: `Rent due from ${plural(r.n, 'tenant')}`, sub: r.last !== r.date ? `${short(r.date)} – ${short(r.last)}` : short(r.date), amount: money(r.minor), href: '#/charges?status=upcoming' });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  const counts = events.reduce((o, e) => ({ ...o, [e.kind]: (o[e.kind] || 0) + 1 }), {});

  return clone({
    generatedAt: now.toISOString(),
    scope: { properties: properties.length, units: units.length },
    attention,
    kpis,
    upcoming: events.map((e) => ({ ...e, inDays: daysBetween(today, e.date) })),
    upcomingCounts: counts,
  });
}
