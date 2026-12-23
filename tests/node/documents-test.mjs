/**
 * Documents for tenants: WhatsApp links, the company's details (logo,
 * contacts) and who may change them, and the statement as a PDF.
 */
globalThis.FIE_ENV = { dataSource: 'cloud', environment: 'local', supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_test' };

const P = process.argv[2];
const dbm = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const { emptyWorkspace } = await import(P + '/js/data/workspace.js');
const { setActorByEmail } = await import(P + '/js/services/access.js');
const { waNumber, waLink, greetingName } = await import(P + '/js/utils/whatsapp.js');

const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra)));
const throws = async (name, fn, re, field) => {
  try { await fn(); t(name, false, 'did not refuse'); } catch (e) { t(name, (!re || re.test(e.message)) && (!field || e.field === field), `${e.message} (${e.field})`); }
};

// ---- WhatsApp
t('Ghana numbers become 233…', waNumber('024 412 3456') === '233244123456' && waNumber('0244-123-456') === '233244123456');
t('international numbers keep their country code', waNumber('+44 7700 900123') === '447700900123' && waNumber('00233244123456') === '233244123456' && waNumber('233244123456') === '233244123456');
t('nonsense gives no number (WhatsApp then asks who to send to)', waNumber('12') === '' && waNumber('') === '');
t('the link carries the message, encoded', waLink('0244123456', 'Paid GH₵ 1,500 & thank you') === 'https://wa.me/233244123456?text=Paid%20GH%E2%82%B5%201%2C500%20%26%20thank%20you');
t('greetings use the first name; companies keep theirs', greetingName('Ama Boateng') === 'Ama' && greetingName('Kente Ltd', true) === 'Kente Ltd');

// ---- Company details
const company = { id: '6a1e0e9e-2222-4c1d-9a5e-0000000000d4', name: 'Docs Test Lettings', city: 'Accra', currency: 'GHS' };
const ceo = { userId: 'b2c3d4e5-0000-4000-8000-0000000000df', email: 'ceo@docstest.example.com', name: 'Esi Owusu' };
dbm.replaceData(emptyWorkspace(company, ceo));
setActorByEmail(ceo.email);
const org = company.id;
const db = dbm.db;
const logo = 'data:image/jpeg;base64,' + 'A'.repeat(400);
t('the CEO may change the company’s details', repo.canEditCompanyProfile());
const saved = await repo.updateCompanyProfile(org, { address: '12 Ring Road, Osu', phone: '030 222 3344', email: 'Accounts@DocsTest.example.com', website: 'www.docstest.example.com', tagline: 'Homes you’ll love', logo });
t('details are saved, the email lower-cased and the website given https://', db.organisations[0].address === '12 Ring Road, Osu' && db.organisations[0].email === 'accounts@docstest.example.com' && db.organisations[0].website === 'https://www.docstest.example.com' && db.organisations[0].logo === logo, db.organisations[0]);
t('…and the change is listed', saved.changed.includes('logo') && saved.changed.includes('address'));
t('…in the audit log, without the picture itself', db.auditLog.some((a) => a.action === 'organisation.updated' && !JSON.stringify(a).includes('AAAA')));
t('the company name is not changed', db.organisations[0].name === 'Docs Test Lettings');
await throws('a logo that isn’t a picture is refused', () => repo.updateCompanyProfile(org, { logo: 'javascript:alert(1)' }), /PNG or JPEG/, 'logo');
await throws('a huge logo is refused', () => repo.updateCompanyProfile(org, { logo: 'data:image/png;base64,' + 'A'.repeat(210000) }), /too large/, 'logo');
await throws('a bad email is refused', () => repo.updateCompanyProfile(org, { email: 'nope' }), /valid email/, 'email');
await throws('a bad phone is refused', () => repo.updateCompanyProfile(org, { phone: 'call me' }), /phone number/, 'phone');
await repo.updateCompanyProfile(org, { ...db.organisations[0], logo: '' });
t('the logo can be removed', db.organisations[0].logo === '');

// Someone below Administrator may not.
(db.team ||= []).push({ id: 'mem-docs-kojo', organisationId: org, name: 'Kojo Asante', email: 'kojo@docstest.example.com', role: 'accounts', authority: 'member', status: 'active', scope: 'all', propertyIds: [] });
const member = (db.team || []).find((m) => m.email === 'kojo@docstest.example.com');
if (member) {
  setActorByEmail(member.email);
  t('a team member can’t change the company’s details', !repo.canEditCompanyProfile());
  await throws('…and the service refuses them too', () => repo.updateCompanyProfile(org, { address: 'Elsewhere' }), /Administrator/);
  setActorByEmail(ceo.email);
} else t('a team member could be added for the permission check', false, (db.team || []).map((m) => m.email));

// ---- Registration number and the company's name
await repo.updateCompanyProfile(org, { ...db.organisations[0], registrationNumber: ' cs123456789 ' });
t('the registration number is saved, in capitals', db.organisations[0].registrationNumber === 'CS123456789', db.organisations[0].registrationNumber);
t('…and goes on documents', repo.companyProfile(org).registrationNumber === 'CS123456789');
await throws('a registration number with odd characters is refused', () => repo.updateCompanyProfile(org, { ...db.organisations[0], registrationNumber: 'CS<script>' }), /letters and numbers/, 'registrationNumber');
t('the CEO may change the company’s name', repo.canRenameCompany());
await throws('a one-letter name is refused', () => repo.updateCompanyProfile(org, { ...db.organisations[0], name: 'X' }), /2 to 120/, 'name');
const before = JSON.stringify(db.organisations[0]);
await throws('a rename the server can’t confirm is refused, on the name field', () => repo.updateCompanyProfile(org, { ...db.organisations[0], name: 'Docs Test Homes', tagline: 'Changed too' }), null, 'name');
t('…and nothing changes, not even the other details', JSON.stringify(db.organisations[0]) === before);
const same = await repo.updateCompanyProfile(org, { ...db.organisations[0], name: '  Docs   Test Lettings ' });
t('the same name with extra spaces isn’t a rename (no server call)', !same.changed.includes('name') && db.organisations[0].name === 'Docs Test Lettings');

db.team.push({ id: 'mem-docs-admin', organisationId: org, name: 'Yaw Admin', email: 'admin@docstest.example.com', role: 'admin', authority: 'administrator', status: 'active', scope: 'all', propertyIds: [] });
setActorByEmail('admin@docstest.example.com');
t('an Administrator may edit the details…', repo.canEditCompanyProfile());
t('…but not the name', !repo.canRenameCompany());
await throws('…and the service refuses a rename from them', () => repo.updateCompanyProfile(org, { ...db.organisations[0], name: 'Admin Homes' }), /Only the CEO/, 'name');
const adminSave = await repo.updateCompanyProfile(org, { address: '14 Ring Road, Osu' });
t('…while their other changes still save (the name is left as it is)', db.organisations[0].address === '14 Ring Road, Osu' && db.organisations[0].name === 'Docs Test Lettings' && !adminSave.changed.includes('name'));
t('…nor the currency', !repo.canChangeCurrency());
await throws('…and the service refuses a currency change from them', () => repo.changeCompanyCurrency(org, 'USD', 'Docs Test Lettings'), /Only the CEO/, 'currency');
setActorByEmail(ceo.email);
t('the CEO may change the currency', repo.canChangeCurrency());

const fs = await import('node:fs');
const sql = fs.readFileSync(P + '/database/migrations/0014_ceo_renames_company.sql', 'utf8');
t('the server function lets only a CEO rename, and checks the name is free', /authority is distinct from 'ceo'/.test(sql) && /company_name_taken/.test(sql) && /grant execute on function public\.rename_my_company\(uuid, text\) to authenticated/.test(sql));
