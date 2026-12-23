/**
 * Changing a company's currency (GHS ↔ USD): only the CEO; money already
 * recorded is relabelled with the same figures; once there is money, the
 * company's name must be typed to confirm. Also checks migration 0017.
 */
const root = process.argv[2];
const repo = await import(root + '/js/services/repository.js');
const { db } = await import(root + '/js/services/demoDatabase.js');
const fs = await import('node:fs');

const assert = (cond, msg) => { if (!cond) { console.log('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
const refuses = async (msg, fn, re, field) => {
  try { await fn(); assert(false, `${msg} (did not refuse)`); } catch (e) { assert((!re || re.test(e.message)) && (!field || e.field === field), `${msg} [${e.message} / ${e.field}]`); }
};

const org = 'org-g29';
const company = db.organisations.find((o) => o.id === org);
const from = company.currency;
const to = from === 'USD' ? 'GHS' : 'USD';
const money = (list) => db[list].filter((r) => r.organisationId === org && 'currency' in r);
const charges = money('charges');
const figures = JSON.stringify(charges.map((c) => c.amountMinor));
const count = repo.moneyRecordCount(org);

assert(repo.canChangeCurrency(), 'the owner may change the currency (demo mode)');
assert(count > 0 && charges.length > 0, `the demo company has money records (${count})`);
await refuses('an unknown currency is refused', () => repo.changeCompanyCurrency(org, 'EUR', company.name), /GHS|USD/, 'currency');
await refuses('with money recorded, the change needs the company name', () => repo.changeCompanyCurrency(org, to), /Type the company/, 'confirm');
await refuses('…and the wrong name is refused', () => repo.changeCompanyCurrency(org, to, 'Some Other Co'), /Type the company/, 'confirm');
assert(company.currency === from && charges.every((c) => c.currency === from), '…and nothing changed');

const r = await repo.changeCompanyCurrency(org, to, `  ${company.name.toUpperCase()} `);
assert(r.currency === to && r.relabelled === count && r.from === from, `the name typed in any case confirms it (${r.relabelled} relabelled)`);
assert(company.currency === to, 'the company now uses the new currency');
assert(['charges', 'payments', 'deposits', 'expenses'].every((k) => money(k).every((x) => x.currency === to)), 'every charge, payment, deposit and expense is relabelled');
assert(JSON.stringify(charges.map((c) => c.amountMinor)) === figures, '…with exactly the same figures (no conversion)');
assert(db.auditLog.some((a) => a.action === 'organisation.currency_changed' && a.summary.includes(`${from} to ${to}`)), 'the change is in the audit log');
const same = await repo.changeCompanyCurrency(org, to);
assert(same.relabelled === 0, 'choosing the currency it already has changes nothing');
await repo.changeCompanyCurrency(org, from, company.name);
assert(company.currency === from && charges.every((c) => c.currency === from), 'and it can be changed back');

const sql = fs.readFileSync(root + '/database/migrations/0017_ceo_changes_currency.sql', 'utf8');
assert(/authority is distinct from 'ceo'/.test(sql) && /currency_ceo_only/.test(sql), 'migration 0017: only a CEO');
assert(/in \('GHS', 'USD'\)/.test(sql), 'migration 0017: GHS or USD only');
assert(/currency_confirm_name/.test(sql) && /v_count > 0 and v_key is distinct from/.test(sql), 'migration 0017: the name is needed once there is money');
assert(/'before currency change'/.test(sql), 'migration 0017: a restore point first, for a real company');
assert(/version = ws\.version \+ 1/.test(sql), 'migration 0017: touched sections get a new version (open browsers reload)');
assert(/grant execute on function public\.set_my_company_currency\(uuid, text, text\) to authenticated/.test(sql) && /revoke execute on function public\.relabel_currency/.test(sql), 'migration 0017: only the main function is callable');
