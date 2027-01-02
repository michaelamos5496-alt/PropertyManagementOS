/**
 * The tenant portal (/portal): what a tenant owes, their receipts, their
 * lease, repairs they report, payments they tell the office about, messages
 * and updates.
 *
 * It talks to /api/portal and nothing else; the session is a cookie this
 * script can't read. The link is /portal#<ref>.<code>: the fragment is never
 * sent to a server. It stays in the address, and on this device, until the PIN
 * is chosen (the code then stops working): people refresh, or move from
 * WhatsApp's browser to their own, before they have chosen one. After that the
 * address is /portal?t=<ref>, so every tenant keeps an address of their own; it
 * opens only their sign-in, and nothing without their PIN.
 */
import { html, mount } from '../utils/dom.js';
import { icon } from '../components/icons.js';
import { FIE_ICON } from '../components/brand.js';
import { waNumber, waLink } from '../utils/whatsapp.js';
import { fromMinor, parseMoney } from '../utils/money.js';
import { imageFileToDataUrl } from '../utils/images.js';
import { openCropper } from '../utils/cropper.js';
import { ymd, toDay, daysBetweenDays } from '../utils/dates.js';
import { PAYMENT_METHODS, MOMO_NETWORKS, RENT_FREQUENCIES, MAINTENANCE_CATEGORIES } from '../data/catalog.js';
import { useCompanyIcon, useFieIcon, useLastIcon } from '../utils/appIcon.js';
import { keepUpdated, unfinished } from '../utils/autoUpdate.js';
import { summarise } from './summary.js';
import { invoiceLines, payToLines } from '../utils/invoice.js';
import { isWhole } from '../utils/unitName.js';
import { VISIT_TIMES, visitWhen, replyState } from '../utils/visit.js';

const $ = (s) => document.querySelector(s);
const main = $('#main');
const tabs = $('#tabs');
const sheet = $('#sheet');
const REF = 'fie.portal-ref';
const remember = (ref) => { try { localStorage.setItem(REF, ref); } catch { /* private browsing */ } };
const remembered = () => { try { return localStorage.getItem(REF) || ''; } catch { return ''; } };

/** In the address, or anywhere in a pasted message. */
const LINK = /(?:#|[?&]t=)([0-9a-f]{8}-[0-9a-f-]{27})(?:\.([A-Z0-9-]{8,9}))?(?![A-Z0-9-])/i;
const CODE = 'fie.portal-code';
const keepCode = (r, c) => { try { if (c) localStorage.setItem(CODE, `${r}.${c}`); else localStorage.removeItem(CODE); } catch { /* private browsing */ } };
const keptCode = (r) => { try { const [a, c] = (localStorage.getItem(CODE) || '').split('.'); return a === r && c ? c : ''; } catch { return ''; } };

let data = null;
let sum = null;
let ref = '';
let code = '';

const currency = () => data.company.currency;
const amount = (minor, cur = currency()) => fromMinor(minor, cur).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const symbol = (cur = currency()) => (cur === 'USD' ? 'US$' : 'GH₵');
const money = (minor, cur = currency()) => `${symbol(cur)}${amount(minor, cur)}`;
const date = (day) => toDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const firstName = () => (data.tenant.type === 'company' ? data.tenant.contactName || data.tenant.name : data.tenant.name).trim().split(/\s+/)[0];
const home = () => sum.current[0] || sum.upcoming[0] || data.leases[0] || null;
const place = (l) => [isWhole(l?.unit) ? '' : l?.unit, l?.property].filter(Boolean).join(', ');

async function api(action, body = {}) {
  let res;
  try {
    res = await fetch('/api/portal', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
  } catch { throw Object.assign(new Error('You seem to be offline. Check your internet connection and try again.'), { code: 'network' }); }
  const out = await res.json().catch(() => ({}));
  if (res.ok) return out;
  const wait = out.until ? ` Try again after ${new Date(out.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.` : ' Ask the office to send you a new link.';
  const text = {
    signin_failed: `That PIN isn’t right.${out.attemptsLeft ? ` You have ${out.attemptsLeft} ${out.attemptsLeft === 1 ? 'try' : 'tries'} left.` : ''}`,
    locked: `Too many wrong PINs.${wait}`,
    code_expired: 'This link has expired. Ask the office to send you a new one.',
    code_blocked: 'This link no longer works. Ask the office to send you a new one.',
    invalid_code: 'This link is not complete or has already been used. Ask the office to send you a new one.',
    needs_setup: 'Ask the office to send you a new link.',
    link_not_found: 'This link no longer works. Ask the office to send you a new one.',
    invalid_message: 'Write a message first.',
    too_many_messages: 'You have sent many messages in the last hour. Wait a little, or call the office.',
    invalid_report: 'Say what is wrong in a few words, then send it again.',
    invalid_visit: 'Choose an answer. For another day, pick a date in the next six months.',
    visit_changed: 'The office has just changed this visit. Close this, then open the report again to see the new day.',
    already_reported: 'You have already told the office about this visit.',
    no_current_lease: 'You can report repairs while you have an active lease. Contact the office instead.',
    too_many_reports: 'You already have several open reports. Contact the office if something new needs fixing.',
    invalid_payment: 'Check the amount and the date, then send it again.',
    already_sent: 'You have already sent this transaction ID. Look under Payments you sent.',
    already_reviewed: 'The office has already dealt with this payment.',
    too_many_payments: 'You have several payments waiting already. Let the office check those first.',
    invalid_photo: 'That photo couldn’t be used. Choose another one.',
    too_many_photos: 'No more photos can be added here.',
    not_signed_in: 'You have been signed out. Open the portal again and enter your PIN.',
    too_many_attempts: 'Too many tries from this connection. Wait a few minutes and try again.',
  }[out.error] || out.message || 'Something went wrong. Please try again in a moment.';
  throw Object.assign(new Error(text), { code: out.error || 'server_error' });
}

/* ---- Signing in ------------------------------------------------------- */

const FIRST_PHOTO = '/assets/images/interiors/living-luxury.jpg';
const cta = (label) => html`<span>${label}</span><i aria-hidden="true">${icon('chevronRight', 20)}</i>`;
const pictureUrl = (image) => (image.startsWith('assets/') ? `/${image}` : image);
/** The photo of the property a link is for, asked for once. '' = none, so the portal's own picture. */
const covers = new Map();
function coverOf(r) {
  if (!covers.has(r)) covers.set(r, api('cover', { ref: r }).then((c) => (c.image ? pictureUrl(c.image) : ''), () => ''));
  return covers.get(r);
}
const welcome = (top, title, text, body = '', own = false) => html`
  <div class="view signin">${own ? html`<img class="signin__photo signin__photo--own" alt="" hidden>` : html`<img class="signin__photo" src="${FIRST_PHOTO}" alt="">`}
    <div class="signin__panel">${top}<h1>${title}</h1><p>${text}</p>${body}</div></div>`;
const brand = (name, logo) => html`<div class="co"><img src="${logo || FIE_ICON}" alt=""><span>${name}</span></div>`;

/** Screens that need the link take it here, so nobody is left without a way in. */
const linkForm = () => html`
  <form class="pad" novalidate data-link>
    <label for="link">Paste your link here</label>
    <input class="linkbox" id="link" name="link" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…/portal#…" aria-describedby="err">
    <p class="err" id="err" role="alert"></p>
    <button class="btn go">${cta('Continue')}</button>
    <p class="sub">It is in the WhatsApp message or email from your landlord’s office. You choose your PIN next.</p>
  </form>`;

function message(title, text, retry = false, askLink = false) {
  tabs.hidden = true;
  mount(main, welcome(brand('Tenant portal'), title, text, askLink ? linkForm() : retry ? html`<button class="btn go" type="button" data-retry>${cta('Try again')}</button>` : ''));
}

async function signIn() {
  useFieIcon('portal');
  ownAddress();
  if (!ref) return message('Your tenant portal', 'Open the link your landlord’s office sent you, or paste it below. If you can’t find it, ask them for a new one.', false, true);
  const cover = coverOf(ref);
  let who;
  try { who = await api('info', { ref }); } catch (e) {
    const gone = e.code === 'link_not_found';
    return message(gone ? 'This link doesn’t work' : 'Can’t open the portal', gone ? 'The office may have sent you a newer one. Open that, or paste it below.' : e.message, !gone, gone);
  }
  code ||= keptCode(ref);
  if (!who.needsSetup) { code = ''; keepCode(); }
  if (who.needsSetup && !code) return message(`Hello ${who.name}`, `To choose your PIN, open the whole link ${who.company} sent you, or paste it below.`, false, true);
  const setup = who.needsSetup;
  tabs.hidden = true;
  const pin = (name, label, auto) => html`<label for="${name}">${label}</label><input id="${name}" name="${name}" type="password" inputmode="numeric" maxlength="6" autocomplete="${auto}" aria-describedby="err" required>`;
  mount(main, welcome(brand(who.company), 'Welcome home', setup ? `Hello ${who.name}. Choose a PIN to open your account.` : `Hello ${who.name}. Enter your PIN to open your account.`, html`
      <form class="pad" novalidate data-setup="${setup}">
        ${pin('pin', setup ? 'Choose a 6-digit PIN' : 'Your 6-digit PIN', setup ? 'new-password' : 'current-password')}
        ${setup ? pin('again', 'Type it again', 'new-password') : ''}
        <p class="err" id="err" role="alert"></p>
        <button class="btn go">${cta(setup ? 'Save PIN and open' : 'Open my account')}</button>
        <p class="sub">${setup ? 'Don’t share your PIN. The office will never ask you for it.' : 'Forgot your PIN? Ask the office to send you a new link.'}</p>
      </form>`, true));
  const img = main.querySelector('.signin__photo');
  const src = await cover;
  img.addEventListener('error', () => { img.src = FIRST_PHOTO; }, { once: true });
  img.classList.toggle('signin__photo--own', Boolean(src));
  img.src = src || FIRST_PHOTO;
  img.hidden = false;
}

main.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.hasAttribute('data-report')) return sendReport(form);
  if (form.hasAttribute('data-message')) return sendMessage(form);
  if (form.hasAttribute('data-pay')) return sendPayment(form);
  if (form.hasAttribute('data-link')) {
    if (readLink(form.link.value)) return start();
    form.querySelector('#err').textContent = 'That isn’t the whole link. Copy all of it from the message, then paste it here.';
    return form.link.focus();
  }
  const setup = form.dataset.setup === 'true';
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const pin = form.pin.value.trim();
  const fail = (text) => { err.textContent = text; form.pin.focus(); };
  if (!/^\d{6}$/.test(pin)) return fail('Your PIN is 6 digits.');
  if (setup && form.again.value.trim() !== pin) return fail('The two PINs are different. Type the same one twice.');
  err.textContent = '';
  button.disabled = true;
  try {
    await api(setup ? 'setup' : 'signin', setup ? { ref, code, pin } : { ref, pin });
    code = '';
    keepCode();
    await start();
  } catch (e) {
    // A used or expired link: don't offer its code again.
    if (['invalid_code', 'code_expired', 'code_blocked'].includes(e.code)) keepCode();
    button.disabled = false; form.pin.value = ''; if (form.again) form.again.value = ''; fail(e.message);
  }
});

/* ---- Screens ---------------------------------------------------------- */

const STATUS = { paid: ['Paid', ''], overdue: ['Overdue', 'w'], partial: ['Part paid', 'w'], due: ['Due today', 'w'], upcoming: ['Upcoming', ''] };
const tag = (status) => html`<span class="tag ${STATUS[status][1]}">${STATUS[status][0]}</span>`;
const dl = (rows) => html`<dl>${rows.filter(([, v]) => v).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const what = (p) => { const names = p.lines.map((l) => sum.charges.find((c) => c.id === l.chargeId)?.description).filter(Boolean); return names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] || 'Payment'; };
const method = (p) => PAYMENT_METHODS[p.method]?.label || 'Payment';
const payment = (p) => html`<button class="item" type="button" data-receipt="${p.id}"><span class="ic">${icon('receipt', 20)}</span><span><strong>${what(p)}</strong><small>${date(p.paidOn)} · ${method(p)}</small></span><span class="num">${money(p.amountMinor, p.currency)}</span></button>`;
/** A bill the office wrote opens with its reason, reference and note. */
const chargeRow = (c) => (c.bill ? html`<button class="item" type="button" data-bill="${c.id}"><span class="ic">${icon('file', 20)}</span><span><strong>${c.description}</strong><small>Pay by ${date(c.dueDate)}${c.bill.reference ? ` · Ref ${c.bill.reference}` : ''}</small></span><span class="end"><span class="num">${money(c.leftMinor || c.amountMinor, c.currency)}</span>${tag(c.status)}</span></button>` : plainCharge(c));
const plainCharge = (c) => html`<div class="item"><span class="grow"><strong>${c.description}</strong><small>Due ${date(c.dueDate)}${c.paidMinor && c.leftMinor ? ` · ${money(c.paidMinor, c.currency)} paid` : ''}</small></span><span class="end"><span class="num">${money(c.leftMinor || c.amountMinor, c.currency)}</span>${tag(c.status)}</span></div>`;

/* Repairs: only what this tenant reported. Cooling is "HVAC" to the office. */
const REPAIR = { open: ['Received', 'w'], scheduled: ['Repair scheduled', ''], in_progress: ['Being fixed', ''], resolved: ['Fixed', ''] };
const CATEGORY = { HVAC: 'Air conditioning', Structural: 'Walls, roof, doors or windows', Grounds: 'Compound or shared areas', Other: 'Something else' };
const canReport = () => Array.isArray(data.repairs);
const openRepairs = () => (data.repairs || []).filter((r) => r.status !== 'resolved');
const repairNote = (r) => (r.status === 'resolved' && r.resolvedAt ? `Fixed ${date(r.resolvedAt.slice(0, 10))}` : r.scheduledFor ? `Visit on ${visitWhen(r.scheduledFor, r.visitTime)}` : `Reported ${date(r.reportedAt.slice(0, 10))}`);
const STEPS = Object.keys(REPAIR);
const repairKey = (r) => `repair-${r.id}-${r.status}-${r.scheduledFor || ''}${r.visitTime ? `-${r.visitTime}` : ''}${r.who ? `-${r.who.key.slice(0, 8)}` : ''}`;
/** What to call it: with a day still to come it is scheduled, even if the office already started on it. */
const stageOf = (r) => (r.status !== 'resolved' && r.scheduledFor && (r.status === 'open' || r.scheduledFor.slice(0, 10) > ymd()) ? 'scheduled' : REPAIR[r.status] ? r.status : 'open');
const stageText = (r) => REPAIR[stageOf(r)][0].toLowerCase();
/** They can answer the planned visit (needs migration 0032). */
const canAnswer = (r) => 'visitReply' in r && r.status !== 'resolved' && Boolean(r.scheduledFor);
/** The planned day has gone by and it isn't fixed: only another day makes sense. */
const visitPassed = (r) => r.scheduledFor.slice(0, 10) < ymd();
function answerText(r) {
  const state = replyState(r);
  if (state === 'agreed') return 'The office agreed to the day you asked for.';
  if (state !== 'current') return '';
  return { home: 'You said you will be home.', enter: 'You said they can go in while you are out.', change: `You asked for ${visitWhen(r.visitReply.day, r.visitReply.time)}. Waiting for the office.` }[r.visitReply.answer] || '';
}
/** Who is coming (needs migration 0033): "Ama Owusu · Staff ID ST-204". */
const whoText = (r) => (r.who && r.scheduledFor && r.status !== 'resolved' ? (r.who.staffId ? `${r.who.name} · Staff ID ${r.who.staffId}` : `${r.who.name} · Outside contractor`) : '');
const REPORTED = { mismatch: 'You told the office that the name or ID didn’t match.', noshow: 'You told the office that no one came.' };
const reportsFor = (r) => (r.visitReports || []).filter((x) => x.forDay === r.scheduledFor?.slice(0, 10) && x.forTime === (r.visitTime || ''));
const repairMoved = (r) => r.status !== 'open' || Boolean(r.scheduledFor);
const repairRow = (r, seen) => { const [label, tone] = REPAIR[stageOf(r)]; const step = STEPS.indexOf(stageOf(r)); const answer = r.status === 'resolved' ? '' : answerText(r); return html`<div class="item repair"><span class="ic">${icon(r.status === 'resolved' ? 'check' : 'wrench', 20)}</span><span><strong>${r.title}</strong><span class="tag ${tone}">${label}</span><small>${CATEGORY[r.category] || r.category} · ${repairNote(r)}</small>${whoText(r) ? html`<small>${whoText(r)}</small>` : ''}<span class="steps" aria-hidden="true">${STEPS.map((_, n) => html`<i class="${n <= step ? 'on' : ''}"></i>`)}</span>${repairMoved(r) && !seen.has(repairKey(r)) ? html`<small class="new">New update</small>` : ''}${answer ? html`<small class="new">${answer}</small>` : ''}<button class="fill" type="button" data-repair="${r.id}">${canAnswer(r) && !answer ? (visitPassed(r) ? 'Reschedule' : 'Answer the visit') : 'Open report'}</button>${photoLine('repair', r.id, r.status !== 'resolved', REPAIR_PHOTOS)}</span></div>`; };
const reportList = () => { const seen = seenUpdates(); return data.repairs.length ? html`<div class="card list">${data.repairs.map((r) => repairRow(r, seen))}</div>` : html`<section class="card"><h2>No reports yet</h2><p class="sub">When you report a repair, you can follow it here.</p><a class="btn go gap" href="#report">${cta('Report a repair')}</a></section>`; };
/** Their repairs have been looked at: nothing about them counts as new any more. */
const keepSeen = (ids) => { try { localStorage.setItem(SEEN(), JSON.stringify(ids.slice(-1000))); } catch { /* private browsing */ } };
let seenOnServer = null;
function addSeen(ids) {
  const seen = new Set([...seenUpdates(), ...ids]);
  keepSeen([...seen]);
  const add = seenOnServer ? [...seen].filter((id) => !seenOnServer.has(id)) : [];
  if (!add.length) return;
  const known = seenOnServer;
  add.forEach((id) => known.add(id));
  api('seen', { add }).catch(() => add.forEach((id) => known.delete(id)));
}
/** What the server remembers, joined with this phone's. Taken out of `got`: it is not one of their records. */
function joinSeen(got) {
  seenOnServer = Array.isArray(got.seen) ? new Set(got.seen) : null;
  delete got.seen;
  addSeen(seenOnServer ? [...seenOnServer] : []);
}
const markRepairsSeen = () => addSeen(updates().map((u) => u.id).filter((id) => id.startsWith('repair-')));
let sent = false;

async function sendReport(form) {
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const title = form.elements.title.value.trim();
  if (title.length < 3) { err.textContent = 'Say what is wrong in a few words.'; form.elements.title.focus(); return; }
  err.textContent = '';
  button.disabled = true;
  let id;
  try {
    ({ id } = await api('report', { leaseId: form.elements.leaseId.value, category: form.elements.category.value, title, description: form.elements.description.value.trim(), urgent: form.elements.urgent.checked }));
  } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  // It is saved even if a photo or this refresh fails: say so, never invite a second report.
  sent = { lost: await sendPicked('repair', id) };
  await reload();
  location.hash = 'repairs';
}
async function reload() {
  try { const got = await api('data'); joinSeen(got); got.repairs ??= data.repairs; got.messages ??= data.messages; keepExtras(got); data = got; sum = summarise(data, ymd()); } catch { /* shown next time */ }
}
/** One slow answer must not make payments and photos disappear. */
const keepExtras = (got) => { if (!got.bills && data.bills) Object.assign(got, { bills: data.bills, appIcon: data.appIcon }); if (!got.notices && data.notices) Object.assign(got, { notices: data.notices, photos: data.photos, payTo: data.payTo }); };

/* Photos: of a repair, a payment or themselves. Made small here, loaded only when opened. */
const REPAIR_PHOTOS = 4;
const PAYMENT_PHOTOS = 2;
const canPhoto = () => Array.isArray(data.photos);
const photosOf = (kind, entity) => (data.photos || []).filter((f) => f.kind === kind && (kind === 'profile' || f.entity === entity));
const loaded = new Map();
const jpeg = (base64) => `data:image/jpeg;base64,${base64}`;
const FILES = html`type="file" accept="image/jpeg,image/png,image/webp"`;
let picked = [];
async function photoSrc(id) {
  if (!loaded.has(id)) loaded.set(id, jpeg((await api('photo', { id })).data));
  return loaded.get(id);
}
async function shrink(file) {
  const small = await imageFileToDataUrl(file, { maxWidth: 1280, maxHeight: 1280, quality: 0.7 });
  return small.length < 790_000 ? small : imageFileToDataUrl(file, { maxWidth: 900, maxHeight: 900, quality: 0.5 });
}
const addPhoto = (kind, entity, url) => api('addPhoto', { kind, entity, data: url.split(',')[1] });
/** Sends the chosen photos; answers how many could not be sent. */
async function sendPicked(kind, entity) {
  let lost = 0;
  for (const url of picked) { try { await addPhoto(kind, entity, url); } catch { lost += 1; } }
  picked = [];
  return lost;
}
const lostNote = (n) => (n ? html`<p class="err">${n === 1 ? 'One photo' : `${n} photos`} could not be sent. Add ${n === 1 ? 'it' : 'them'} again below.</p>` : '');
const photoLine = (kind, entity, open, max) => {
  const n = photosOf(kind, entity).length;
  if (!canPhoto() || (!n && !open)) return '';
  return html`<span class="photoline">${n ? html`<button class="link" type="button" data-photos="${kind}:${entity}">${n === 1 ? '1 photo' : `${n} photos`}</button>` : ''}${open && n < max ? html`<label class="link file">Add photo<input ${FILES} data-add-photo="${kind}:${entity}"></label>` : ''}</span>`;
};
const thumbs = () => picked.map((url, i) => html`<span class="thumb"><img src="${url}" alt="Photo ${i + 1}"><button type="button" data-unpick="${i}" aria-label="Remove photo ${i + 1}">${icon('close', 14)}</button></span>`);
const picker = (label, max) => (canPhoto() ? html`<div><label class="file upload">${icon('image', 20)} ${label}<input ${FILES} ${max > 1 ? 'multiple' : ''} data-pick="${max}"></label><div class="thumbs" data-thumbs></div></div>` : '');
const drawThumbs = () => { const box = $('[data-thumbs]'); if (box) mount(box, html`${thumbs()}`); };
function openPhotos(key) {
  const [kind, ...rest] = key.split(':');
  const list = photosOf(kind, rest.join(':'));
  mount(sheet, html`<div class="row"><h2 id="sheet-title">${list.length === 1 ? 'Photo' : 'Photos'}</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div><div class="gallery">${list.map(() => html`<p class="sub">Loading…</p>`)}</div>`);
  sheet.showModal();
  const slots = [...sheet.querySelectorAll('.gallery > p')];
  list.forEach((f, i) => photoSrc(f.id).then((src) => { const img = new Image(); img.src = src; img.alt = `Photo ${i + 1}`; slots[i].replaceWith(img); }).catch((e) => { slots[i].textContent = e.message; }));
}
document.addEventListener('change', async (event) => {
  const el = event.target;
  if (el.dataset.method !== undefined) return payMethod(el.form);
  const files = [...(el.files || [])];
  if (!files.length) return;
  const err = el.closest('form, section')?.querySelector('.err');
  const fail = (text) => { if (err?.isConnected) err.textContent = text; else alert(text); };
  if (err) err.textContent = '';
  el.value = '';
  if (el.dataset.addPhoto === 'profile:') return cropPortrait(files[0]);
  if (el.dataset.pick) {
    const max = Number(el.dataset.pick);
    try { for (const f of files) { if (picked.length >= max) { fail(`You can add up to ${max} photos.`); break; } picked.push(await shrink(f)); } } catch (e) { fail(e.message); }
    drawThumbs();
  } else if (el.dataset.addPhoto) {
    const [kind, ...rest] = el.dataset.addPhoto.split(':');
    const label = el.closest('label');
    label.classList.add('busy');
    el.disabled = true;
    try {
      await addPhoto(kind, rest.join(':'), await shrink(files[0]));
      await reload();
      const reports = $('[data-reports]');
      if (reports) mount(reports, html`${reportList()}`); // the form below keeps what is typed
      else show(false);
    } catch (e) { label.classList.remove('busy'); el.disabled = false; fail(e.message); }
  }
});

/* Their own photo, so the office knows who they are. They fit it into the round frame first. */
let crop = null;
async function cropPortrait(source) {
  crop = null;
  mount(sheet, html`<div class="row"><h2 id="sheet-title">Fit your photo</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div>
    <p class="sub">Drag to move it. Pinch or use the slider to zoom.</p><div class="cropbox" data-crop></div>
    <p class="err" role="alert"></p><button class="btn" type="button" data-crop-save disabled>Save photo</button>`);
  if (!sheet.open) sheet.showModal();
  const box = sheet.querySelector('[data-crop]');
  try { crop = await openCropper(box, source); if (box.isConnected) sheet.querySelector('[data-crop-save]').disabled = false; } catch (e) { if (box.isConnected) sheet.querySelector('.err').textContent = e.message; }
}
async function saveCrop(button) {
  button.disabled = true;
  try { await addPhoto('profile', '', crop.toDataUrl()); } catch (e) { button.disabled = false; sheet.querySelector('.err').textContent = e.message; return; }
  await reload();
  sheet.close();
  drawPortrait();
  drawAvatar();
}
function drawPortrait() {
  const box = $('[data-portrait]');
  if (!box) return;
  const [photo] = photosOf('profile');
  mount(box, html`<span class="portrait">${photo && loaded.has(photo.id) ? html`<img src="${loaded.get(photo.id)}" alt="Your photo">` : icon('user', 26)}</span>
    <div class="grow"><h2>Your photo</h2><p class="sub">Only you and the office see it.</p><span class="photoline"><label class="link file">${photo ? 'Change' : 'Add photo'}<input ${FILES} data-add-photo="profile:"></label>${photo ? html`<button class="link" type="button" data-crop-portrait>Crop</button><button class="link" type="button" data-remove-portrait>Remove</button>` : ''}</span><p class="err" role="alert"></p></div>`);
  if (photo && !loaded.has(photo.id)) photoSrc(photo.id).then(drawPortrait).catch(() => {});
}

/* Payments they made outside the portal. The office checks each one and records
 * it; what they owe only changes then. */
const canPay = () => Array.isArray(data.notices) && data.leases.length > 0;
const waiting = () => (data.notices || []).filter((n) => ['waiting', 'asked'].includes(n.status));
const waitingMinor = () => waiting().reduce((n, x) => n + x.amountMinor, 0);
const PAY_WITH = ['mobile_money', 'bank_transfer', 'cash', 'other'];
const MISSING = { transaction_id: 'transaction ID', reference: 'reference', sender: 'sender’s name' };
const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);
const missingWords = (keys, method) => listed(keys.map((k) => (method === 'cash' && k === 'reference' ? 'name of who took the cash' : MISSING[k])));
let payFor = ''; // the bill being paid, when they came from one
const billToPay = () => sum.charges.find((c) => c.id === payFor && c.leftMinor);
const payReference = () => { const b = billToPay()?.bill; if (b?.reference || b?.number) return b.reference || b.number; const l = home(); return [isWhole(l?.unit) ? l.property : l?.unit, l?.reference].filter(Boolean)[0] || data.tenant.name; };
/** The bill they came from, or everything due that they haven't already sent. */
const toPay = () => { const b = billToPay(); return b ? b.leftMinor : Math.max(0, sum.owedMinor - waitingMinor()); };
const copyRow = (label, value, copy = value) => html`<div class="copyrow"><span class="grow"><small>${label}</small><strong>${value}</strong></span>${copy ? html`<button class="copy" type="button" data-copy="${copy}" aria-label="Copy ${label.toLowerCase()}">Copy</button>` : ''}</div>`;
const digits = (v) => String(v).replace(/\s+/g, '');
function paySteps(method) {
  const { momo, bank, cash } = data.payTo || {};
  const ask = (what) => html`<p class="paynote">${data.company.name} hasn’t added its ${what} here yet. <a href="#contact">Ask the office</a> for it before you send any money.</p>`;
  const due = toPay();
  const cur = billToPay()?.currency || currency();
  const rows = html`${due ? copyRow('Amount', money(due, cur), fromMinor(due, cur).toFixed(2)) : ''}${copyRow('Reference to use', payReference())}`;
  if (method === 'mobile_money') return momo?.number ? html`<div class="payto">${copyRow(`${MOMO_NETWORKS[momo.network] || 'Mobile Money'} number`, momo.number, digits(momo.number))}${copyRow('Name you should see', momo.name, '')}${rows}</div><p class="paynote">If another name shows, stop and call the office. Don’t enter your PIN.</p>` : ask('Mobile Money number');
  if (method === 'bank_transfer') return bank?.account ? html`<div class="payto">${copyRow('Bank', [bank.bank, bank.branch].filter(Boolean).join(', '), '')}${copyRow('Account number', bank.account, digits(bank.account))}${copyRow('Account name', bank.name)}${rows}</div>` : ask('bank account');
  if (method === 'cash') return html`<p class="paynote">${cash || 'Pay at the office, to a member of staff.'} Ask for the name of the person who takes the money.</p>`;
  return html`<p class="paynote">Agree with the office how to pay first. <a href="#contact">Write to the office</a>.</p>`;
}
/** Show the steps and the questions that fit the chosen method. */
function payMethod(form) {
  const method = form.elements.method.value;
  mount(form.querySelector('[data-steps]'), html`${paySteps(method)}`);
  for (const el of form.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(method);
  form.querySelector('[for=reference]').textContent = method === 'cash' ? 'Who did you give it to?' : 'Reference you used';
  form.querySelector('[for=senderName]').textContent = method === 'cash' ? 'Who paid?' : 'Name on the account you paid from';
  payWarned(form, '');
}
const payWarned = (form, keys) => { form.dataset.warned = keys; form.querySelector('[data-send] span').textContent = keys ? 'Send without it' : 'Send to the office'; };
let paid = null;
async function sendPayment(form) {
  const err = form.querySelector('#err');
  const button = form.querySelector('[data-send]');
  const f = form.elements;
  const value = (name) => f[name].value.trim();
  const fail = (text, name) => { err.textContent = text; f[name]?.focus(); };
  const method = value('method');
  const minor = parseMoney(value('amount'), currency());
  if (!minor) return fail('Enter the amount you paid.', 'amount');
  if (!value('paidOn') || value('paidOn') > ymd()) return fail('Choose the day you paid. It can’t be in the future.', 'paidOn');
  const transactionId = method === 'cash' ? '' : value('transactionId');
  const missing = [!transactionId && method !== 'cash' && 'transaction_id', !value('reference') && 'reference', !value('senderName') && 'sender'].filter(Boolean);
  if (missing.length && form.dataset.warned !== missing.join()) {
    payWarned(form, missing.join());
    return fail(`You left out the ${missingWords(missing, method)}. Add it so the office can find your payment faster, or send without it.`, { transaction_id: 'transactionId', reference: 'reference', sender: 'senderName' }[missing[0]]);
  }
  err.textContent = '';
  button.disabled = true;
  let id;
  try {
    ({ id } = await api('pay', { leaseId: value('leaseId'), amountMinor: minor, method, momoNetwork: method === 'mobile_money' ? value('momoNetwork') : '', paidOn: value('paidOn'), senderName: value('senderName'), senderNumber: method === 'mobile_money' ? value('senderNumber') : '', transactionId, reference: value('reference'), note: value('note') }));
  } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  paid = { lost: await sendPicked('payment', id) };
  await reload();
  location.hash = 'payments';
}
const NOTICE = { waiting: ['Being checked', ''], asked: ['Needs an answer', 'w'], received: ['Received', ''], refused: ['Not received', 'w'] };
function noticeRow(n) {
  const receipt = n.paymentId && data.payments.find((p) => p.id === n.paymentId);
  const open = ['waiting', 'asked'].includes(n.status);
  const [label, tone] = n.status === 'received' && !receipt ? ['Reversed', 'w'] : NOTICE[n.status];
  return html`<div class="item"><span class="grow"><strong class="num">${money(n.amountMinor, n.currency)}</strong><small>${PAYMENT_METHODS[n.method].label} · ${date(n.paidOn)}${n.transactionId ? ` · ID ${n.transactionId}` : ''}</small>
    ${n.status === 'asked' || n.status === 'refused' ? html`<small>Office: “${n.officeNote}”</small>` : ''}
    ${n.status === 'received' && !receipt ? html`<small>The office recorded this, then reversed it. Ask them why.</small>` : ''}
    ${open && n.missing.length ? html`<small class="new">Missing: ${missingWords(n.missing, n.method)}</small>` : ''}
    <span class="photoline">${open && (n.missing.length || n.status === 'asked') ? html`<button class="link" type="button" data-details="${n.id}">${n.missing.length ? 'Add missing details' : 'Correct the details'}</button>` : ''}${receipt ? html`<button class="link" type="button" data-receipt="${receipt.id}">See receipt</button>` : ''}${photoLine('payment', n.id, open, PAYMENT_PHOTOS)}</span></span><span class="tag ${tone}">${label}</span></div>`;
}
const noticeList = () => (data.notices?.length ? html`<section><h2>Payments you sent</h2><div class="card list">${data.notices.slice(0, 8).map(noticeRow)}</div></section>` : '');
function openDetails(n) {
  const input = (name, label, value, max) => html`<label for="d-${name}">${label}</label><input id="d-${name}" name="${name}" maxlength="${max}" autocomplete="off" value="${value}">`;
  mount(sheet, html`<div class="row"><h2 id="sheet-title">Payment of ${money(n.amountMinor, n.currency)}</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div>
    ${n.status === 'asked' ? html`<p class="sub">Office: “${n.officeNote}”</p>` : ''}
    <form class="pad report" novalidate data-details-form="${n.id}">
      ${n.method === 'cash' ? '' : input('transactionId', 'Transaction ID', n.transactionId, 60)}
      ${input('reference', n.method === 'cash' ? 'Who did you give it to?' : 'Reference you used', n.reference, 80)}
      ${input('senderName', n.method === 'cash' ? 'Who paid?' : 'Name on the account you paid from', n.senderName, 120)}
      <p class="err" role="alert"></p><button class="btn">Send to the office</button></form>`);
  sheet.showModal();
}
/** One repair in full, and their answer to the planned visit. */
/** Who to expect, to compare with the person at the door. */
const whoCard = (r) => html`<section class="card pad who"><h2>Who is coming</h2>${r.who
  ? html`${dl([['Name', r.who.name], ['Staff ID', r.who.staffId], ['Job', r.who.kind === 'contractor' ? 'Outside contractor' : r.who.role]])}<p class="sub">${r.who.staffId ? 'Ask to see their staff ID before you let them in. The name and the ID must both match.' : `Sent by ${data.company.name}. Ask for their name before you let them in.`}</p>`
  : html`<p class="sub">The office hasn’t said who is coming yet. Their name and staff ID will show here.</p>`}</section>`;
/** Telling the office that the wrong person came, or no one did. */
function problemCard(r) {
  const sent = reportsFor(r);
  const can = (kind) => !sent.some((x) => x.kind === kind && !x.handledAt);
  const pick = (kind, name, title) => (can(kind) ? html`<label><input type="radio" name="kind" value="${kind}"><span>${icon(name, 20)}${title}</span></label>` : '');
  const missed = r.scheduledFor.slice(0, 10) <= ymd() && !(replyState(r) === 'current' && r.visitReply.answer === 'change');
  const phone = data.company.phone;
  return html`<form class="card pad report" novalidate data-problem="${r.id}" data-day="${r.scheduledFor.slice(0, 10)}" data-time="${r.visitTime || ''}">
    <fieldset><legend><h2>Something wrong with the visit?</h2></legend>
      ${sent.map((x) => html`<p class="sub" data-sent>${REPORTED[x.kind]} ${x.handledAt ? 'The office has dealt with it.' : 'They will get back to you.'}</p>`)}
      <div class="choices answers">${pick('mismatch', 'alert', 'The name or ID doesn’t match')}${missed ? pick('noshow', 'clock', 'No one came') : ''}</div></fieldset>
    <div class="fields" data-after hidden>
      <p class="err" data-danger hidden>Don’t let them in.${phone ? html` <a href="tel:${phone}">Call the office</a> now if they are still there.` : ''}</p>
      <div class="fields"><label for="p-note">What happened? (optional)</label><textarea id="p-note" name="note" rows="2" maxlength="500" placeholder="The name they gave, or how long you waited"></textarea></div>
      <p class="err" role="alert" data-err></p><button class="btn go">${cta('Tell the office')}</button></div></form>`;
}
async function sendProblem(form) {
  const button = form.querySelector('.btn');
  const err = form.querySelector('[data-err]');
  button.disabled = true;
  err.textContent = '';
  try { await api('visitReport', { id: form.dataset.problem, forDay: form.dataset.day, forTime: form.dataset.time, kind: form.elements.kind.value, note: form.elements.note.value.trim() }); } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  await reload();
  const list = $('[data-reports]');
  if (list) mount(list, html`${reportList()}`); else show();
  const r = data.repairs.find((x) => x.id === form.dataset.problem);
  sheet.close();
  if (r) { openRepair(r); sheet.querySelector('[data-sent]')?.scrollIntoView({ block: 'center' }); }
}
function openRepair(r) {
  const reply = replyState(r) === 'current' ? r.visitReply : null;
  const passed = canAnswer(r) && visitPassed(r);
  const noName = 'who' in r && !r.who; // they only let in someone the office has named
  const pick = (id, name, title) => html`<label><input type="radio" name="answer" value="${id}" ${reply?.answer === id ? 'checked' : ''} ${id === 'enter' && noName ? 'disabled' : ''}><span>${icon(name, 20)}${title}</span></label>`;
  const answer = answerText(r);
  mount(sheet, html`<div class="row"><h2 id="sheet-title">${r.title}</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div>
    <section class="card sheetcard">${dl([['Status', REPAIR[stageOf(r)][0]], r.scheduledFor && r.status !== 'resolved' && ['Visit', visitWhen(r.scheduledFor, r.visitTime)], ['Kind', CATEGORY[r.category] || r.category], ['Reported', date(r.reportedAt.slice(0, 10))], r.resolvedAt && ['Fixed', date(r.resolvedAt.slice(0, 10))]].filter(Boolean))}${r.description ? html`<p class="sub">${r.description}</p>` : ''}</section>
    ${canAnswer(r) && 'who' in r ? whoCard(r) : ''}
    ${canAnswer(r) ? html`<form class="card pad report" novalidate data-visit="${r.id}" data-day="${r.scheduledFor.slice(0, 10)}" data-time="${r.visitTime || ''}" data-who="${r.who?.key || ''}">
      <fieldset><legend><h2>${passed ? 'The planned day has passed' : `Visit on ${visitWhen(r.scheduledFor, r.visitTime)}`}</h2></legend>${answer ? html`<p class="sub">${answer}${reply ? ' You can change your answer.' : ''}</p>` : ''}
        <div class="choices answers">${passed ? '' : html`${pick('home', 'check', 'I’m available')}${pick('enter', 'key', 'Not available, but you can go in')}`}${pick('change', 'calendar', 'Reschedule')}</div>${noName && !passed ? html`<p class="sub">You can allow them in while you are out once the office names who is coming.</p>` : ''}</fieldset>
      <div class="fields" data-after ${reply ? '' : 'hidden'}>
      <div class="pair" data-change ${reply?.answer === 'change' ? '' : 'hidden'}><div class="fields"><label for="v-day">Which day?</label><input id="v-day" name="day" type="date" min="${ymd()}" value="${reply?.day || ''}"></div>
        <div class="fields"><label for="v-time">What time?</label><select id="v-time" name="time">${Object.entries(VISIT_TIMES).map(([id, label]) => html`<option value="${id}" ${id === (reply?.time || '') ? 'selected' : ''}>${label}</option>`)}</select></div></div>
      <div class="fields"><label for="v-note">Comment (optional)</label><textarea id="v-note" name="note" rows="2" maxlength="500" placeholder="The key is with the security man">${reply?.note || ''}</textarea></div>
      <p class="err" role="alert"></p><button class="btn go">${cta(reply ? 'Change my answer' : 'Send to the office')}</button></div></form>`
      : r.status !== 'resolved' ? html`<p class="sub sheetnote">${r.scheduledFor ? '' : 'The office hasn’t set a day yet. When they do, you can answer here.'}</p>` : ''}
    ${canAnswer(r) && 'who' in r ? problemCard(r) : ''}`);
  sheet.showModal();
}
sheet.addEventListener('change', (event) => {
  if (event.target.name === 'kind') {
    const problem = event.target.form;
    problem.querySelector('[data-after]').hidden = false;
    problem.querySelector('[data-danger]').hidden = event.target.value !== 'mismatch';
    problem.querySelector('.btn').scrollIntoView({ block: 'nearest' });
  }
  if (event.target.name !== 'answer') return;
  const form = event.target.form;
  form.querySelector('[data-after]').hidden = false;
  form.querySelector('[data-change]').hidden = event.target.value !== 'change';
  form.querySelector('.err').textContent = '';
  form.querySelector('.btn').scrollIntoView({ block: 'nearest' });
});
async function sendVisit(form) {
  const f = form.elements;
  const err = form.querySelector('.err');
  const button = form.querySelector('.btn');
  const answer = f.answer.value;
  if (!answer) { err.textContent = 'Choose one of the three answers.'; return; }
  if (answer === 'change' && (!f.day.value || f.day.value < ymd())) { err.textContent = 'Choose the day that suits you.'; f.day.focus(); return; }
  if (answer === 'change' && f.day.value === form.dataset.day && f.time.value === form.dataset.time) { err.textContent = 'That is the day already planned. Choose another day or time.'; f.day.focus(); return; }
  err.textContent = '';
  button.disabled = true;
  try { await api('visit', { id: form.dataset.visit, forDay: form.dataset.day, forTime: form.dataset.time, forWho: form.dataset.who, answer, day: answer === 'change' ? f.day.value : '', time: answer === 'change' ? f.time.value : '', note: f.note.value.trim() }); } catch (e) {
    button.disabled = false;
    err.textContent = e.message;
    if (e.code === 'visit_changed') { await reload(); const list = $('[data-reports]'); if (list) mount(list, html`${reportList()}`); }
    return;
  }
  await reload();
  sheet.close();
  const list = $('[data-reports]'); // the form beside it keeps what is typed
  if (list) mount(list, html`${reportList()}`); else show();
}
sheet.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.hasAttribute('data-visit')) return sendVisit(form);
  if (form.hasAttribute('data-problem')) return sendProblem(form);
  const value = (name) => form.elements[name]?.value.trim() || '';
  const button = form.querySelector('.btn');
  if (!value('transactionId') && !value('reference') && !value('senderName')) { form.querySelector('.err').textContent = 'Fill in at least one.'; return; }
  button.disabled = true;
  try { await api('payDetails', { id: form.dataset.detailsForm, transactionId: value('transactionId'), reference: value('reference'), senderName: value('senderName') }); } catch (e) { button.disabled = false; form.querySelector('.err').textContent = e.message; return; }
  await reload();
  show();
});

/* Messages with the office. The topic decides which of its staff see them. */
const TOPIC = { general: 'Something else', rent: 'Rent and payments', repair: 'A repair', lease: 'My lease' };
const canMessage = () => Array.isArray(data.messages);
const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const bubble = (m) => html`<div class="bubble ${m.fromTenant ? 'me' : ''}"><small>${m.fromTenant ? 'You' : m.author ? `${m.author}, ${data.company.name}` : data.company.name} · ${TOPIC[m.topic]}</small><p>${m.text}</p><small>${when(m.at)}</small></div>`;
const bubbles = () => (data.messages.length ? data.messages.map(bubble) : html`<p class="sub">No messages yet. Write to the office below.</p>`);

/* Updates: worked out from their own records; which ones were seen is kept with the tenant
   (migration 0031), and on this phone for when that can't be reached. */
const SEEN = () => `fie.portal-seen.${ref}`;
const seenUpdates = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN()) || '[]')); } catch { return new Set(); } };
const openBills = () => sum.charges.filter((c) => c.bill && c.leftMinor);
/** Due bills are already among the updates as payments due. */
const newBills = () => openBills().filter((c) => c.dueDate > ymd() && daysBetweenDays(c.bill.sentAt.slice(0, 10), ymd()) <= 30);
function updates() {
  const today = ymd();
  const days = (day) => daysBetweenDays(today, day);
  return [
    ...newBills().map((c) => ({ id: `bill-${c.id}`, icon: 'file', title: `New bill: ${c.description}`, text: `${money(c.leftMinor, c.currency)}, pay by ${date(c.dueDate)}`, bill: c.id })),
    ...sum.due.map((c) => ({ id: `due-${c.id}-${c.status}`, icon: 'alert', title: c.status === 'overdue' ? `${c.description} is overdue` : `${c.description} is due today`, text: `${money(c.leftMinor, c.currency)}, due ${date(c.dueDate)}`, ...(c.bill ? { bill: c.id } : { href: '#payments' }) })),
    ...(sum.next && !newBills().includes(sum.next) && days(sum.next.dueDate) <= 7 ? [{ id: `next-${sum.next.id}`, icon: 'calendar', title: 'Payment due soon', text: `${sum.next.description}, ${money(sum.next.leftMinor, sum.next.currency)} on ${date(sum.next.dueDate)}`, href: '#payments' }] : []),
    ...sum.current.filter((l) => days(l.terminatedOn || l.endDate) <= 60).map((l) => ({ id: `lease-${l.id}-${l.terminatedOn || l.endDate}`, icon: 'lease', title: 'Your lease ends soon', text: `${place(l)}, on ${date(l.terminatedOn || l.endDate)}`, href: '#lease' })),
    ...(data.repairs || []).filter((r) => repairMoved(r) && !(r.resolvedAt && days(r.resolvedAt.slice(0, 10)) < -30)).map((r) => ({ id: repairKey(r), icon: 'wrench', title: `${r.title}: ${stageText(r)}`, text: repairNote(r), href: '#repairs' })),
    ...(data.notices || []).filter((n) => ['asked', 'refused'].includes(n.status) && days(n.at.slice(0, 10)) >= -30).map((n) => ({ id: `notice-${n.id}-${n.status}`, icon: 'alert', title: n.status === 'asked' ? 'The office has a question about your payment' : 'Payment not received', text: `${money(n.amountMinor, n.currency)}: ${n.officeNote}`, href: '#payments' })),
    ...data.payments.filter((p) => days(p.paidOn) >= -30).map((p) => ({ id: `pay-${p.id}`, icon: 'receipt', title: `Your receipt${p.receiptNumber ? ` ${p.receiptNumber}` : ''}`, text: `The office recorded ${money(p.amountMinor, p.currency)} on ${date(p.paidOn)}. Tap to open it.`, receipt: p.id })),
  ];
}
const fresh = () => { const seen = seenUpdates(); return updates().filter((u) => !seen.has(u.id)); };
const ofRepair = (u) => u.id.startsWith('repair-');
/** New items: repairs on Repairs; Messages in the menu counts messages and the other updates. */
const counts = () => ({ repairs: fresh().filter(ofRepair).length, messages: canMessage() ? data.messages.filter((m) => m.unread).length : 0, updates: fresh().filter((u) => !ofRepair(u)).length });
/** A bill or receipt opens from its update; the others lead to their page. */
const updateRow = (u, body) => (u.bill ? html`<button class="item" type="button" data-bill="${u.bill}">${body}</button>` : u.receipt ? html`<button class="item" type="button" data-receipt="${u.receipt}">${body}</button>` : html`<a class="item plain" href="${u.href}">${body}</a>`);
const updateList = () => { const seen = seenUpdates(); const list = updates().sort((a, b) => seen.has(a.id) - seen.has(b.id)); return list.length ? html`<div class="card list">${list.slice(0, 30).map((u) => updateRow(u, html`<span class="ic">${icon(u.icon, 20)}</span><span><strong>${u.title}</strong><small>${u.text}</small></span>${seen.has(u.id) ? '' : html`<span class="tag">New</span>`}`))}</div>` : html`<p class="card sub">Nothing new. Bills, receipts, repairs and lease dates show here.</p>`; };

/** Ask for new messages; `seen` marks everything shown as read. */
async function pull(seen) {
  try { data.messages = (await api('messages', seen ? { seen } : {})).messages; } catch { /* next time */ }
}
const markUpdates = () => addSeen(updates().map((u) => u.id));
function markMessages() {
  const last = data.messages.at(-1)?.id;
  if (data.messages.some((m) => m.unread)) pull(last).then(() => { if (data) drawTabs(); });
}
async function sendMessage(form) {
  const err = form.querySelector('#err');
  const button = form.querySelector('.btn');
  const text = form.elements.text.value.trim();
  if (!text) { err.textContent = 'Write a message first.'; form.elements.text.focus(); return; }
  err.textContent = '';
  button.disabled = true;
  try { await api('message', { topic: form.elements.topic.value, text }); } catch (e) { button.disabled = false; err.textContent = e.message; return; }
  form.elements.text.value = '';
  await pull();
  button.disabled = false;
  const box = $('[data-bubbles]');
  if (box) { mount(box, html`${bubbles()}`); box.scrollTop = box.scrollHeight; }
}
/**
 * Changes the office makes (a repair's status, a payment, a message) arrive
 * while the portal is open. On pages with a form only the lists are redrawn,
 * so nothing being typed is lost.
 */
async function refresh() {
  if (!data || document.visibilityState !== 'visible') return;
  let got;
  try { got = await api('data'); } catch { return; /* next time */ }
  if (!data || got.ref !== ref) return;
  joinSeen(got);
  const records = (d) => JSON.stringify({ ...d, messages: null });
  const last = data.messages?.at(-1)?.id;
  got.repairs ??= data.repairs;
  got.messages ??= data.messages;
  keepExtras(got);
  const changed = records(got) !== records(data);
  const newPayTo = JSON.stringify(got.payTo) !== JSON.stringify(data.payTo);
  data = got;
  followIcon();
  sum = summarise(data, ymd());
  // The office changed where to pay: never leave an old number on screen.
  const paying = $('[data-pay]');
  if (paying && newPayTo) mount(paying.querySelector('[data-steps]'), html`${paySteps(paying.elements.method.value)}`);
  const reports = $('[data-reports]');
  const news = $('[data-updates]');
  const box = $('[data-bubbles]');
  if (reports) { if (changed) { mount(reports, html`${reportList()}`); markRepairsSeen(); } }
  else if (news) {
    if (changed) mount(news, html`${updateList()}`);
    markUpdates();
  } else if (box) {
    if (data.messages.at(-1)?.id !== last) { mount(box, html`${bubbles()}`); box.scrollTop = box.scrollHeight; }
    markMessages();
  } else if (changed && !sheet.open && !['pay', 'report'].includes(view())) { const top = main.scrollTop; show(false); main.scrollTop = top; }
  drawTabs();
}
setInterval(refresh, 20_000);
document.addEventListener('visibilitychange', refresh);
window.addEventListener('online', refresh);
keepUpdated({ busy: () => picked.length > 0 || unfinished() || Boolean($('[data-pay][data-step="2"]')) });

const officeDetails = () => {
  const c = data.company;
  const l = home();
  const text = `Hello, this is ${data.tenant.name}${l ? ` from ${place(l)}` : ''}. `;
  return html`
    ${waNumber(c.phone) ? html`<section class="card"><h2>Message on WhatsApp</h2><p class="sub">Your name and home are already filled in.</p><a class="btn wa" href="${waLink(c.phone, text)}" target="_blank" rel="noopener">${icon('message', 18)} Write a message</a></section>` : ''}
    ${c.phone || c.email || c.address ? html`<section class="card">${dl([['Phone', c.phone ? html`<a href="tel:${c.phone}">${c.phone}</a>` : ''], ['Email', c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : ''], ['Address', c.address]])}</section>` : html`<p class="card sub">${c.name} hasn’t added its contact details yet.</p>`}
    ${canPhoto() ? html`<section class="card row" data-portrait></section>` : ''}
    <button class="link" type="button" data-signout>Sign out</button>`;
};

/* Added to a home screen, the portal has no browser refresh button. */
const refreshButton = () => html`<button class="refresh" type="button" data-refresh aria-label="Refresh" title="Refresh">${icon('refresh', 20)}</button>`;
const initials = () => data.tenant.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const tools = () => html`<div class="tools">${refreshButton()}<a class="avatar" href="#contact" aria-label="Your photo and the office" data-avatar>${initials()}</a></div>`;
const head = (title) => html`<header class="row"><h1>${title}</h1>${tools()}</header>`;
const backHead = (title, to) => html`<header class="row back"><a class="refresh" href="${to}" aria-label="Back">${icon('chevronLeft', 20)}</a><h1>${title}</h1>${refreshButton()}</header>`;

/* Their home: the property's photo and the rooms. Asked for once per visit. */
let homes = null;
async function loadHomes() {
  const mine = ref;
  let got;
  try { got = await api('homes'); } catch { return; /* the plain panel stays */ }
  if (!data || ref !== mine) return;
  homes = got;
  for (const box of main.querySelectorAll('[data-photo-of]')) mount(box, housePhoto(box.dataset.photoOf));
  for (const box of main.querySelectorAll('[data-rooms-of]')) mount(box, html`${rooms(box.dataset.roomsOf)}`);
}
const homeOf = (id) => homes?.homes?.[id] || {};
function housePhoto(id) {
  const src = homeOf(id).image || homes?.images?.[homeOf(id).propertyId];
  return src ? html`<img src="${pictureUrl(src)}" alt="">` : html`<span class="nophoto">${icon('building', 56)}</span>`;
}
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const roomList = (id) => { const h = homeOf(id); return [h.bedrooms > 0 && ['bed', h.bedrooms, h.bedrooms === 1 ? 'Bed' : 'Beds'], h.bathrooms > 0 && ['bath', h.bathrooms, h.bathrooms === 1 ? 'Bath' : 'Baths'], h.sizeSqm > 0 && ['ruler', h.sizeSqm, 'sqm']].filter(Boolean); };
const rooms = (id) => roomList(id).map(([i, n, label]) => html`<span class="pill">${icon(i, 16)} ${n} ${label}</span>`);
const house = (l, pill, link) => html`<div class="house"><div class="house__photo" data-photo-of="${l.id}">${housePhoto(l.id)}</div><span class="house__pill">${pill}</span>${link ? html`<a class="refresh house__go" href="${link}" aria-label="See your lease">${icon('arrowUpRight', 20)}</a>` : ''}</div>`;
const address = (l) => html`<h2 class="address">${icon('pin', 18)}<span>${place(l) || 'Your home'}${where(l) ? html`<small>${where(l)}</small>` : ''}</span></h2>`;
const where = (l) => [l.area, l.city].filter(Boolean).join(', ');
const daysLeft = (l) => Math.max(0, daysBetweenDays(ymd(), l.terminatedOn || l.endDate));
const shortDay = (day) => toDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const tiles = (list) => html`<div class="tiles">${list.filter(Boolean).map(([i, value, label, href]) => (href ? html`<a class="tile" href="${href}">${icon(i, 20)}<strong>${value}</strong><small>${label}</small></a>` : html`<div class="tile">${icon(i, 20)}<strong>${value}</strong><small>${label}</small></div>`))}</div>`;
const officeCard = () => html`<section><h2>Your landlord’s office</h2><div class="card office"><img src="${data.company.logo || FIE_ICON}" alt=""><span class="grow"><strong>${data.company.name}</strong>${data.company.phone ? html`<small><a href="tel:${data.company.phone}">${data.company.phone}</a></small>` : ''}</span><a class="btn small" href="#contact">${canMessage() ? 'Message' : 'Contact'}</a></div></section>`;
function drawAvatar() {
  const box = $('[data-avatar]');
  const [photo] = photosOf('profile');
  if (!box) return;
  if (!photo) { box.textContent = initials(); return; }
  if (loaded.has(photo.id)) mount(box, html`<img src="${loaded.get(photo.id)}" alt="">`);
  else photoSrc(photo.id).then(drawAvatar).catch(() => {});
}
let payFilter = 'all';
/** Reload, unless something is being typed (then only the lists are updated) or there is no connection. */
async function refreshNow(button) {
  button.disabled = true;
  const typing = picked.length > 0 || [...main.querySelectorAll('textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file])')].some((f) => f.value !== f.defaultValue);
  if (navigator.onLine && !typing) return location.reload();
  if (navigator.onLine) await refresh();
  button.disabled = false;
  main.querySelector('.refreshed')?.remove();
  const note = document.createElement('p');
  note.className = 'refreshed sub';
  note.setAttribute('role', 'status');
  note.textContent = navigator.onLine ? 'Up to date.' : 'You seem to be offline. Check your internet connection and try again.';
  button.closest('header').after(note);
}

function thanksForPaying() {
  const done = paid;
  paid = null;
  return done ? html`<section class="card" role="status"><h2>Sent to the office</h2><p class="sub">They will check that the money arrived. What you owe changes once they confirm it, and your receipt shows here.</p>${lostNote(done.lost)}</section>` : '';
}

/** Two tabs at the top of a page. */
const SPLIT = { repairs: 'repairs', report: 'repairs', contact: 'contact', updates: 'contact' };
function drawSplit() {
  const box = $('[data-split]');
  if (!box) return;
  const count = counts();
  const list = SPLIT[view()] === 'repairs' ? [['repairs', 'Your reports', count.repairs], ['report', 'Report a repair', 0]] : [['contact', canMessage() ? 'Messages' : 'Contact', count.messages], ['updates', 'Updates', count.updates]];
  mount(box, html`${list.map(([id, label, n]) => html`<a href="#${id}" ${id === view() ? html`aria-current="page"` : ''}>${label}${n ? html`<b aria-label="${n} new">${n > 9 ? '9+' : n}</b>` : ''}</a>`)}`);
}
const split = (label) => html`<nav class="split" aria-label="${label}" data-split></nav>`;

const VIEWS = {
  pay: () => {
    const billed = data.leases.filter((l) => l.id === billToPay()?.leaseId);
    const leases = sum.current.length ? [...sum.current, ...billed.filter((l) => !sum.current.includes(l))] : data.leases;
    const set = { mobile_money: data.payTo?.momo?.number, bank_transfer: data.payTo?.bank?.account, cash: data.payTo?.cash };
    const methods = [...PAY_WITH].sort((a, b) => Boolean(set[b]) - Boolean(set[a]));
    const bill = billToPay();
    const left = toPay();
    const sentMinor = waitingMinor();
    const sentNote = !sentMinor ? '' : bill ? `You already sent ${money(sentMinor)} that the office is checking. Only send a new one if you paid again.` : `${money(sentMinor)} you sent is being checked, so it is not counted here.`;
    const about = bill ? `${bill.description}, pay by ${date(bill.dueDate)}` : left ? (!sum.overdueMinor ? 'Due today.' : sum.overdueMinor === sum.owedMinor ? 'All of this is overdue.' : 'Some of this is overdue.') : sum.next ? `Next: ${sum.next.description}, ${money(sum.next.leftMinor, sum.next.currency)} on ${date(sum.next.dueDate)}. You can pay early.` : 'You can still tell the office about a payment.';
    const me = data.tenant.name;
    return html`
      <div class="view">${backHead('Make a payment', '#payments')}
        <section class="card ink due" ${bill ? html`data-paying-bill` : ''}><p class="sub">${bill ? 'This bill' : 'To pay now'}</p><p class="big">${left ? money(left, bill?.currency) : 'Nothing due'}</p><p class="sub">${about}</p>${sentNote ? html`<p class="sub">${sentNote}</p>` : ''}</section>
        <form class="view-form report" novalidate data-pay data-step="1">
          <section class="card" data-part="1"><fieldset><legend><h2 tabindex="-1">1. Pay</h2></legend>
            <p class="sub">The portal doesn’t take money. Choose how you will pay.</p>
            <div class="choices">${methods.map((m, i) => html`<label><input type="radio" name="method" value="${m}" data-method ${i ? '' : 'checked'}><span>${m === 'other' ? 'Another way' : PAYMENT_METHODS[m].label}</span></label>`)}</div></fieldset>
            <div data-steps aria-live="polite"></div>
            <button class="btn go onlyphone" type="button" data-go-step="2">${cta('I have paid')}</button></section>
          <section class="card pad" data-part="2"><div class="row"><h2 tabindex="-1">2. Tell the office</h2><button class="link onlyphone" type="button" data-go-step="1">How to pay</button></div>
            ${leases.length > 1 ? html`<label for="leaseId">Which home?</label><select id="leaseId" name="leaseId">${leases.map((l) => html`<option value="${l.id}" ${l.id === bill?.leaseId ? 'selected' : ''}>${place(l) || l.reference}</option>`)}</select>` : html`<input type="hidden" name="leaseId" value="${leases[0]?.id || ''}">`}
            <div class="pair"><div class="fields"><label for="amount">Amount you paid (${symbol()})</label><input id="amount" name="amount" inputmode="decimal" autocomplete="off" value="${left ? fromMinor(left, currency()).toFixed(2) : ''}" aria-describedby="err"></div>
              <div class="fields"><label for="paidOn">Day you paid</label><input id="paidOn" name="paidOn" type="date" max="${ymd()}" value="${ymd()}"></div></div>
            <div class="fields" data-for="mobile_money bank_transfer other"><label for="transactionId">Transaction ID</label><input id="transactionId" name="transactionId" maxlength="60" autocomplete="off" aria-describedby="txn-hint"><p class="sub" id="txn-hint">It is in the message or receipt you got after paying.</p></div>
            <div class="fields"><label for="reference">Reference you used</label><input id="reference" name="reference" maxlength="80" autocomplete="off">
              <button class="fill" type="button" data-for="mobile_money bank_transfer other" data-fill="reference" data-value="${payReference()}">I used ${payReference()}</button></div>
            <div class="fields"><label for="senderName">Name on the account you paid from</label><input id="senderName" name="senderName" maxlength="120" autocomplete="name">
              <button class="fill" type="button" data-fill="senderName" data-value="${me}">It was ${me}</button></div>
            ${picker('Add a screenshot or receipt (optional)', PAYMENT_PHOTOS)}
            <details class="more"><summary>Add more details (optional)</summary><div class="fields">
              <div class="fields" data-for="mobile_money"><label for="momoNetwork">Network you paid from</label><select id="momoNetwork" name="momoNetwork"><option value="">Choose</option>${Object.entries(MOMO_NETWORKS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
                <label for="senderNumber">Number you paid from</label><input id="senderNumber" name="senderNumber" inputmode="tel" maxlength="20" autocomplete="tel"></div>
              <label for="note">Note</label><textarea id="note" name="note" rows="2" maxlength="500">${bill ? `For: ${bill.description}` : ''}</textarea></div></details>
            <p class="err" id="err" role="alert"></p>
            <button class="btn go" data-send>${cta('Send to the office')}</button></section>
        </form>
      </div>`;
  },
  home: () => {
    const l = home();
    const coming = openBills().filter((c) => c.dueDate > ymd());
    const state = sum.overdueMinor ? 'Overdue' : sum.owedMinor ? 'Due today' : 'Up to date';
    return html`
    <div class="view">
      <header class="row"><div>${brand(data.company.name, data.company.logo)}<h1>Hello ${firstName()}</h1></div>${tools()}</header>
      <div class="cols"><div class="col">
      <section class="card listing">
        ${l ? house(l, html`<span class="${sum.overdueMinor ? 'late' : ''}">${state}</span>`, '#lease') : ''}
        <div class="listing__body">
          <p class="price"><small>To pay now</small>${money(sum.owedMinor)}</p>
          ${l ? html`<div class="pills" data-rooms-of="${l.id}">${rooms(l.id)}</div>${address(l)}` : ''}
          <p class="sub">${sum.overdueMinor ? (sum.overdueMinor === sum.owedMinor ? 'All of this is overdue.' : `${money(sum.overdueMinor)} of this is overdue.`) : sum.owedMinor ? 'Due today.' : sum.next ? `Nothing to pay until ${date(sum.next.dueDate)}.` : 'Nothing to pay.'}</p>
          ${waiting().length ? html`<p class="sub">${money(waitingMinor())} you sent is being checked by the office.</p>` : ''}
          ${!sum.owedMinor ? '' : canPay() ? html`<a class="btn go" href="#pay">${cta('Make a payment')}</a>` : html`<a class="btn go" href="#contact">${cta('Contact the office to pay')}</a>`}
        </div>
      </section>
      ${tiles([
        sum.next && ['calendar', shortDay(sum.next.dueDate), sum.next.bill ? 'Next bill' : 'Next rent', '#payments'],
        sum.current[0] && ['lease', daysLeft(sum.current[0]), daysLeft(sum.current[0]) === 1 ? 'Day left' : 'Days left', '#lease'],
        canReport() && ['wrench', openRepairs().length, openRepairs().length === 1 ? 'Repair' : 'Repairs', '#repairs'],
        ['receipt', data.payments.length, data.payments.length === 1 ? 'Receipt' : 'Receipts', '#payments'],
      ])}
      </div><div class="col">
      ${sum.due.length ? html`<section><h2>What this is for</h2><div class="card list">${sum.due.map(chargeRow)}</div></section>` : ''}
      ${coming.length ? html`<section><h2>Bills from the office</h2><div class="card list">${coming.map(chargeRow)}</div></section>` : ''}
      ${sum.creditMinor ? html`<section class="card row"><div><h2>Credit</h2><p class="sub">Paid in advance, not yet used</p></div><strong class="num">${money(sum.creditMinor)}</strong></section>` : ''}
      ${sum.next && !sum.next.bill ? html`<section class="card row"><div><h2>Next payment</h2><p class="sub">${sum.next.description}, due ${date(sum.next.dueDate)}</p></div><strong class="num">${money(sum.next.leftMinor, sum.next.currency)}</strong></section>` : ''}
      ${canReport() ? html`<section class="card row"><div><h2>Repairs</h2><p class="sub">${openRepairs().length ? `${openRepairs()[0].title}: ${stageText(openRepairs()[0])}${openRepairs().length > 1 ? `, and ${openRepairs().length - 1} more` : ''}` : 'Something broken? Tell the office.'}</p></div><a class="link" href="${openRepairs().length ? '#repairs' : '#report'}">${openRepairs().length ? 'See progress' : 'Report a repair'}</a></section>` : ''}
      <section><div class="row"><h2>Latest payments</h2>${data.payments.length > 3 ? html`<a class="link" href="#payments">See all</a>` : ''}</div>
        <div class="card list">${data.payments.length ? data.payments.slice(0, 3).map(payment) : html`<p class="sub">No payments recorded yet.</p>`}</div></section>
      ${officeCard()}
      </div></div>
    </div>`;
  },
  payments: () => {
    const chips = [['all', 'All'], ['owed', 'To pay'], ['receipts', 'Receipts'], ...(data.notices?.length ? [['sent', 'Sent']] : [])];
    if (!chips.some(([id]) => id === payFilter)) payFilter = 'all';
    const on = (id) => payFilter === 'all' || payFilter === id;
    const charges = payFilter === 'owed' ? sum.charges.filter((c) => c.leftMinor) : [...sum.charges].reverse();
    return html`
    <div class="view">${head('Payments')}
      <div class="cols flip"><div class="col">
      ${thanksForPaying()}
      <section class="card ink"><p class="sub">To pay now</p><p class="big">${sum.owedMinor ? money(sum.owedMinor) : 'Nothing due'}</p><p class="sub">${sum.overdueMinor ? (sum.overdueMinor === sum.owedMinor ? 'All of this is overdue.' : `${money(sum.overdueMinor)} of this is overdue.`) : sum.owedMinor ? 'Due today.' : 'Everything due so far is paid.'}</p>${waiting().length ? html`<p class="sub">${money(waitingMinor())} you sent is being checked by the office.</p>` : ''}${sum.owedMinor && canPay() ? html`<a class="btn go gap" href="#pay">${cta('Make a payment')}</a>` : ''}</section>
      <section class="card row"><h2>Total paid</h2><strong class="num">${money(sum.paidMinor)}</strong></section>
      </div><div class="col">
      <div class="chips" role="group" aria-label="Show">${chips.map(([id, label]) => html`<button class="chip" type="button" data-filter="${id}" aria-pressed="${id === payFilter}">${label}</button>`)}</div>
      ${on('sent') ? noticeList() : ''}
      ${on('receipts') ? html`<section><h2>Receipts</h2><div class="card list">${data.payments.length ? data.payments.map(payment) : html`<p class="sub">Your receipts show here once the office records a payment.</p>`}</div></section>` : ''}
      ${on('owed') ? html`<section><h2>Rent and charges</h2><div class="card list">${charges.length ? charges.map(chargeRow) : html`<p class="sub">${payFilter === 'owed' ? 'Nothing left to pay.' : 'No charges yet.'}</p>`}</div></section>` : ''}
      </div></div>
    </div>`;
  },
  repairs: () => {
    const thanks = sent;
    sent = false;
    return html`
      <div class="view">${head('Repairs')}${split('Repairs')}
        ${thanks ? html`<section class="card" role="status"><h2>Report sent</h2><p class="sub">The office can see it now. Check back here to follow it.</p>${lostNote(thanks.lost)}</section>` : ''}
        <div class="narrow" data-reports aria-live="polite">${reportList()}</div>
      </div>`;
  },
  report: () => {
    const phone = data.company.phone;
    return html`
      <div class="view">${head('Repairs')}${split('Repairs')}
        <div class="narrow">
        ${sum.current.length ? html`
          <section class="card"><h2>Report a repair</h2>
            <p class="sub">In danger from fire, gas or electricity? Get to safety, then ${phone ? html`<a href="tel:${phone}">call the office</a>` : 'call the office'}.</p>
            <form class="pad report" novalidate data-report>
              ${sum.current.length > 1 ? html`<label for="leaseId">Which home?</label><select id="leaseId" name="leaseId">${sum.current.map((l) => html`<option value="${l.id}">${place(l) || l.reference}</option>`)}</select>` : html`<input type="hidden" name="leaseId" value="${sum.current[0].id}">`}
              <label for="category">What kind of problem?</label>
              <select id="category" name="category">${MAINTENANCE_CATEGORIES.filter((c) => c !== 'Renovation').map((c) => html`<option value="${c}">${CATEGORY[c] || c}</option>`)}</select>
              <label for="title">What is wrong?</label>
              <input id="title" name="title" maxlength="140" autocomplete="off" placeholder="Kitchen tap is leaking" aria-describedby="err" required>
              <label for="description">More details (optional)</label>
              <textarea id="description" name="description" rows="3" maxlength="1000" placeholder="When it started, and when someone can come"></textarea>
              ${picker('Add photos (optional, up to 4)', REPAIR_PHOTOS)}
              <label class="check"><input type="checkbox" name="urgent"> This is urgent</label>
              <p class="err" id="err" role="alert"></p>
              <button class="btn go">${cta('Send to the office')}</button>
            </form></section>` : html`<p class="card sub">You can report repairs here while your lease is active. Until then, contact the office.</p>`}
        </div>
      </div>`;
  },
  lease: () => {
    const today = ymd();
    const list = data.leases;
    return html`
      <div class="view ${list.length ? 'bleed' : ''}">${list.length ? html`<header class="row"><a class="refresh back__home" href="#home" aria-label="Back to home">${icon('chevronLeft', 20)}</a><h1>Your lease</h1>${tools()}</header>` : head('Your lease')}
        <div class="cols"><div class="col">
        ${list.length ? list.map((l) => {
          const last = l.terminatedOn || l.endDate;
          const left = daysBetweenDays(today, last);
          const state = l.startDate > today ? 'Starts soon' : left < 0 ? 'Ended' : 'Active';
          const done = Math.min(100, Math.max(0, (daysBetweenDays(l.startDate, today) / Math.max(1, daysBetweenDays(l.startDate, last))) * 100));
          return html`
            <section class="card listing">${house(l, state)}
              <div class="listing__body">${l.rent ? html`<p class="price"><small>Rent per ${RENT_FREQUENCIES[l.rentFrequency]?.per || 'month'}</small>${symbol()}${Number(l.rent).toLocaleString('en-GB', { minimumFractionDigits: 2 })}</p>` : ''}
              <div class="pills" data-rooms-of="${l.id}">${rooms(l.id)}</div>${address(l)}
              ${state === 'Active' ? html`<div><progress max="100" value="${Math.round(done)}" aria-label="Lease time used"></progress><p class="sub">${left === 0 ? 'Ends today' : `${plural(left, 'day')} left`}</p></div>` : ''}
              ${dl([['Starts', date(l.startDate)], ['Ends', date(last)], ['Lease number', l.reference]])}</div>
            </section>`;
        }) : html`<p class="card sub">No lease on record yet.</p>`}
        </div><div class="col">
        ${data.depositHeldMinor > 0 ? html`<section class="card row"><div><h2>Deposit held</h2><p class="sub">Kept by the office under your lease</p></div><strong class="num">${money(data.depositHeldMinor)}</strong></section>` : ''}
        ${officeCard()}
        </div></div>
      </div>`;
  },
  contact: () => {
    if (!canMessage()) {
      return html`<div class="view">${head('Contact the office')}${split('Contact')}
        <p>If a payment is missing or a figure looks wrong, send the office your receipt or transfer reference.</p>${officeDetails()}</div>`;
    }
    const topic = [...data.messages].reverse().find((m) => !m.fromTenant)?.topic || (sum.owedMinor ? 'rent' : 'general');
    return html`
      <div class="view">${head('Messages')}${split('Messages')}
        <div class="cols"><div class="col">
        <section class="card"><h2>${data.company.name}</h2>
          <div class="bubbles" data-bubbles tabindex="0" aria-label="Messages" aria-live="polite">${bubbles()}</div>
          <form class="pad report" novalidate data-message>
            <label for="topic">About</label>
            <select id="topic" name="topic">${['rent', 'repair', 'lease', 'general'].map((t) => html`<option value="${t}" ${t === topic ? 'selected' : ''}>${TOPIC[t]}</option>`)}</select>
            <label for="text">Your message</label>
            <textarea id="text" name="text" rows="3" maxlength="2000" aria-describedby="err"></textarea>
            <p class="err" id="err" role="alert"></p>
            <button class="btn">Send</button>
          </form></section>
        </div><div class="col">
        ${officeDetails()}
        </div></div>
      </div>`;
  },
  updates: () => html`
      <div class="view">${head('Updates')}${split('Messages')}
        <div class="narrow" data-updates aria-live="polite">${updateList()}</div>
      </div>`,
};

/** A receipt or invoice: the company's letterhead, its number, and what it lists. */
const paper = (title, number, day, body) => html`
  <div class="row noprint"><h2 id="sheet-title">${title}</h2><button class="x" type="button" data-close aria-label="Close">${icon('close', 20)}</button></div>
  <div class="paper"><div class="letter">${brand(data.company.name, data.company.logo)}<small>${[data.company.address, data.company.phone, data.company.email].filter(Boolean).join(' · ')}</small></div>
    <div class="letter__no"><b>${title}</b><span>${number ? `No. ${number}` : ''}<br>${date(day)}</span></div>
    ${body}</div>`;
const printButton = html`<button class="btn noprint" type="button" data-print>Print or save as PDF</button>`;
const lineRows = (rows) => html`<div class="lines">${rows.map(([name, note, value]) => html`<div><span>${name}${note ? html`<small>${note}</small>` : ''}</span><span class="num">${value}</span></div>`)}</div>`;
const totalRow = (label, value) => html`<div class="total"><span>${label}</span><b class="num">${value}</b></div>`;

function receipt(p) {
  const l = data.leases.find((x) => x.id === p.leaseId);
  const cash = (minor) => money(minor, p.currency);
  const spare = p.amountMinor - p.lines.reduce((n, x) => n + x.amountMinor, 0);
  mount(sheet, html`${paper('Receipt', p.receiptNumber, p.paidOn, html`
    ${dl([['Received from', data.tenant.name], ['Home', place(l)], ['Paid by', method(p)]])}
    ${lineRows([...p.lines.map((x) => [sum.charges.find((c) => c.id === x.chargeId)?.description || 'Charge', '', cash(x.amountMinor)]), ...(spare > 0 ? [['Kept for your next payment', '', cash(spare)]] : [])])}
    ${totalRow('Total received', cash(p.amountMinor))}`)}${printButton}`);
  sheet.showModal();
}

function openBill(c) {
  const l = data.leases.find((x) => x.id === c.leaseId);
  const cash = (minor) => money(minor, c.currency);
  const lines = invoiceLines(c);
  const total = lines.reduce((n, x) => n + x.amountMinor, 0);
  const how = c.leftMinor ? payToLines(data.payTo) : [];
  mount(sheet, html`${paper('Invoice', c.bill.number, c.bill.issueDate || c.bill.sentAt.slice(0, 10), html`
    ${dl([['Bill to', data.tenant.name], ['Home', place(l)], ['Pay by', date(c.dueDate)], ['Reference', c.bill.reference], ['Status', STATUS[c.status][0]]])}
    ${lineRows([...lines.map((x) => [x.description, x.quantity === 1 ? '' : `${x.quantity} × ${cash(x.unitMinor)}`, cash(x.amountMinor)]),
      ...(c.amountMinor !== total ? [['Adjustment', '', `${c.amountMinor > total ? '+' : '−'}${cash(Math.abs(c.amountMinor - total))}`]] : []),
      ...(c.paidMinor ? [['Already paid', '', `−${cash(c.paidMinor)}`]] : [])])}
    ${totalRow(c.leftMinor ? 'To pay' : 'Nothing left to pay', cash(c.leftMinor))}
    ${c.bill.note ? html`<p class="sub">Office: “${c.bill.note}”</p>` : ''}
    ${how.length ? html`<h3>How to pay</h3>${dl(how)}` : ''}`)}
    ${c.leftMinor ? (canPay() ? html`<button class="btn go noprint" type="button" data-pay-bill="${c.id}">${cta('Make a payment')}</button>` : html`<a class="btn go noprint" href="#contact">${cta('Contact the office to pay')}</a>`) : ''}
    ${printButton}`);
  sheet.showModal();
}

/** The page asked for, if this company has it. */
function view() {
  const asked = location.hash.slice(1);
  return Object.hasOwn(VIEWS, asked) && (SPLIT[asked] !== 'repairs' || canReport()) && (asked !== 'pay' || canPay()) ? asked : 'home';
}
function show(focus = true) {
  if (!data) return;
  const id = view();
  picked = [];
  if (id !== 'pay') payFor = '';
  if (sheet.open) sheet.close();
  mount(main, VIEWS[id]());
  main.scrollTop = 0;
  tabs.hidden = false;
  if (id === 'contact' && canMessage()) { const box = $('[data-bubbles]'); box.scrollTop = box.scrollHeight; markMessages(); }
  if (id === 'updates') markUpdates();
  if (id === 'repairs') markRepairsSeen();
  if (id === 'pay') payMethod($('[data-pay]'));
  drawPortrait();
  drawAvatar();
  drawTabs();
  if (focus) main.focus({ preventScroll: true });
}

function drawTabs() {
  const id = SPLIT[view()] || view();
  const { repairs, messages, updates: news } = counts();
  const count = { repairs, contact: messages + news };
  drawSplit();
  mount(tabs, html`${brand(data.company.name, data.company.logo)}${[['home', 'home', 'Home'], ['payments', 'receipt', 'Payments'], ...(canPay() ? [['pay', 'plus', 'Pay']] : []), ...(canReport() ? [['repairs', 'wrench', 'Repairs']] : []), ['lease', 'lease', 'Lease'], ['contact', 'message', canMessage() ? 'Messages' : 'Contact']].map(([t, i, label]) => html`<a class="${t === 'pay' ? 'plus' : t === 'lease' && canPay() && canReport() ? 'wide' : ''}" href="#${t}" ${t === id ? html`aria-current="page"` : ''}><i>${icon(i, 22)}</i>${label}${count[t] ? html`<b class="count" aria-label="${count[t]} new">${count[t] > 9 ? '9+' : count[t]}</b>` : ''}</a>`)}`);
}

document.addEventListener('click', async (event) => {
  const b = event.target.closest('button');
  if (event.target === sheet || b?.hasAttribute('data-close')) sheet.close();
  else if (b?.dataset.receipt) receipt(data.payments.find((p) => p.id === b.dataset.receipt));
  else if (b?.dataset.bill) openBill(sum.charges.find((c) => c.id === b.dataset.bill));
  else if (b?.dataset.payBill) { payFor = b.dataset.payBill; location.hash = 'pay'; }
  else if (b?.dataset.fill) { const box = b.form.elements[b.dataset.fill]; box.value = b.dataset.value; box.focus({ preventScroll: true }); }
  else if (b?.dataset.goStep) { const part = b.form.querySelector(`[data-part="${b.dataset.goStep}"]`); b.form.dataset.step = b.dataset.goStep; part.scrollIntoView({ block: 'start' }); part.querySelector('h2').focus({ preventScroll: true }); }
  else if (b?.dataset.filter) { payFilter = b.dataset.filter; const top = main.scrollTop; show(false); main.scrollTop = top; main.querySelector(`[data-filter="${payFilter}"]`)?.focus({ preventScroll: true }); }
  else if (b?.dataset.photos) openPhotos(b.dataset.photos);
  else if (b?.dataset.repair) openRepair(data.repairs.find((r) => r.id === b.dataset.repair));
  else if (b?.dataset.details) openDetails(data.notices.find((n) => n.id === b.dataset.details));
  else if (b?.dataset.unpick) { picked.splice(Number(b.dataset.unpick), 1); drawThumbs(); }
  else if (b?.dataset.copy) {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch { getSelection().selectAllChildren(b.parentElement.querySelector('strong')); b.textContent = 'Selected'; }
  } else if (b?.hasAttribute('data-remove-portrait')) {
    if (b.dataset.sure === undefined) { b.dataset.sure = ''; b.textContent = 'Press again to remove'; return; }
    b.disabled = true;
    try { await api('removePhoto'); data.photos = data.photos.filter((f) => f.kind !== 'profile'); drawPortrait(); drawAvatar(); } catch (e) { b.disabled = false; $('[data-portrait] .err').textContent = e.message; }
  } else if (b?.hasAttribute('data-crop-save')) saveCrop(b);
  else if (b?.hasAttribute('data-crop-portrait')) photoSrc(photosOf('profile')[0].id).then(cropPortrait).catch((e) => { $('[data-portrait] .err').textContent = e.message; });
  else if (b?.hasAttribute('data-print')) window.print();
  else if (b?.hasAttribute('data-retry')) start();
  else if (b?.hasAttribute('data-refresh')) refreshNow(b);
  else if (b?.hasAttribute('data-signout')) {
    try { await api('signout'); } catch (e) { b.textContent = e.message; return; }
    data = null;
    loaded.clear();
    homes = null;
    history.replaceState(null, '', location.pathname);
    signIn(); // puts their own address back
  }
});

/** The portal's icon is the company's logo. */
const followIcon = () => { if (data.appIcon) useCompanyIcon('portal', data.appIcon.company, data.appIcon.version, ref); };
useLastIcon('portal');

async function start() {
  try {
    const got = await api('data');
    // A link for someone else on a shared phone: ask for their PIN instead.
    if (ref && got.ref !== ref) return signIn();
    data = got;
    ref = got.ref;
    remember(ref);
    joinSeen(data);
    ownAddress(true);
    sum = summarise(data, ymd());
    document.title = `${data.company.name} · Tenant portal`;
    show(false);
    loadHomes();
    followIcon();
  } catch (e) {
    data = null;
    if (e.code === 'not_signed_in') return signIn();
    message('Can’t open the portal', e.message, true);
  }
}

/** This tenant's own address, keeping the open tab. A link not used yet stays until they are in. */
function ownAddress(signedIn = false) {
  const unused = LINK.test(location.hash);
  if (!ref || (unused && !signedIn)) return;
  const at = `${location.pathname}?t=${ref}${unused ? '' : location.hash}`;
  if (at !== location.pathname + location.search + location.hash) history.replaceState(null, '', at);
}
function readLink(from = location.hash) {
  const link = LINK.exec(from);
  if (!link) return false;
  [, ref, code = ''] = link;
  remember(ref);
  if (code) keepCode(ref, code);
  return true;
}
window.addEventListener('hashchange', () => { if (readLink()) start(); else show(); });
if (!readLink() && !readLink(location.search)) ref = remembered();
start();
