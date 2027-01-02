/**
 * The FIE website: the page at the main address, for everyone (js/home-gate.js
 * decides before the first paint; links into the app, sign-in, reset and
 * setup links and /admin skip it). A product site: what FIE does, how it
 * works, setup, prices, questions. "Log in" / "Open dashboard" and
 * "Request a demo" resolve with 'signin' or 'request'; app.js then shows the
 * splash and opens the app, sign-in or the request form.
 *
 * The device pictures (assets/images/home/) and the drawn pictures in the
 * tiles use the fictional demonstration company (Sankofa Homes) and made-up
 * names, never a real client.
 *
 * PLANS hold the price list. CONTACT below is a placeholder until the real
 * details are supplied: the contact
 * section only lists the details that are filled in.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { brandLogo } from './brand.js';
import { currentTheme, toggleTheme } from '../utils/theme.js';

/* ---- To be supplied ------------------------------------------------- */

/** The price list: one plan, everything included. Leave prices [] to hide the amounts. */
const PLANS = [
  {
    name: 'FIE Licence', for: 'Everything FIE does, for landlords and property companies',
    prices: [
      { amount: 'GH₵ 6,000', per: 'for 1 year', note: '' },
      { amount: 'GH₵ 15,000', per: 'for 3 years', note: 'Save GH₵ 3,000' },
    ],
    features: ['Unlimited staff accounts', 'Price fixed for 3 years on the 3-year licence', 'Rent tracking and reports', 'Receipts and statements', 'WhatsApp receipts and reminders', 'Tenant portal', 'Messages with tenants', 'Bills sent to tenants', 'Payments confirmed from the portal', 'Import from Excel', 'Your logo, company name and app icon', 'Technical support', 'Data storage and backups', 'Updates and new features', 'Cloud synchronisation', 'Free guided setup', 'Free 15-day trial first'],
  },
];

/** How a company gets set up: [title, tag, text, paid] */
const SETUP = [
  ['Do it yourself', 'Free', 'Import your units, tenants and leases from an Excel sheet, or add buildings floor by floor and copy a floor upwards. A checklist shows you the next step.', false],
  ['Guided setup', 'Free', 'The FIE team walks you through your first building, your tenants and your team, online or in person.', false],
  ['Done for you', 'Paid service', 'Send us your properties, tenants and leases in any form: a spreadsheet, a notebook or photos. We enter everything and train your staff. Priced by the size of your portfolio.', true],
];

/** Leave a value '' and it is not shown. */
const CONTACT = { company: '', email: '', phone: '', whatsapp: '', location: '' };

/* ---- Content -------------------------------------------------------- */


const STEPS = [
  ['Try it free, or buy', 'Request a demo for a free 15-day trial with your own company, or request access to buy FIE straight away. The FIE team gets in touch and sets up your workspace. Add your Mobile Money number and bank account, and tenants see them in their portal.'],
  ['Set up your buildings', 'Add each building floor by floor, or import your rooms from Excel. Same rooms on every floor? Set one and copy it up.'],
  ['Add tenants and leases', 'Register tenants and their leases, or bring them in from the same spreadsheet. FIE schedules every rent date, and gives you each tenant’s portal link to send.'],
  ['Record rent, FIE does the rest', 'Payments, receipts, balances, arrears and reports stay up to date on their own.'],
];

const FEATURES = [
  ['building', 'Buildings, floor by floor', 'Floors, rooms, flats and shops in their places. Copy a floor upwards in one click; edit a room type once and every room of that type follows.'],
  ['bed', 'Hostels, by the bed', 'Each bed is its own unit with its own tenant, lease and rent. Rooms are colour-coded for girls, boys or mixed, worked out from who lives there.'],
  ['upload', 'Import from Excel', 'Bring in units, tenants and leases from a spreadsheet. FIE tidies the data, creates missing blocks and room types, and suggests a fix for anything it can’t read.'],
  ['lease', 'Tenants and leases', 'Contact and ID details for every tenant, any kind of ID. Lease terms, renewals and move-outs, with every rent date scheduled.'],
  ['wallet', 'Payments and receipts', 'Cash, bank and Mobile Money recorded and receipted, balances updated at once. A transaction ID is never recorded twice by mistake, and one transfer can pay for several tenants.'],
  ['message', 'WhatsApp, built in', 'Send receipts, statements and balance reminders on WhatsApp with the message already typed. No SMS account needed.'],
  ['alert', 'Arrears by age', 'Who is behind, by how much and for how long, so you know who to call first.'],
  ['coins', 'Deposits and expenses', 'Security deposits worked out from the percentage you set for each property, held and returned properly; each property’s costs next to its income.'],
  ['image', 'Your brand, not ours', 'Your logo and company name on your workspace, your team’s sign-in page, receipts and statements.'],
  ['user', 'Tenant portal', 'Tenants see their balance, receipts and lease on their own phone. Add a tenant and their private link is ready to send by WhatsApp or email.'],
  ['mail', 'Messages with tenants', 'Write to one tenant, or to everyone at a property at once. Each message reaches the colleagues whose role and properties it concerns.'],
  ['file', 'Bills for anything', 'Water, electricity, a repair: write a bill with the reason, a reference and a date to pay by. It shows in the tenant’s portal, and counts towards what they owe from its due date.'],
  ['checkCircle', 'Payments to confirm', 'Tenants send the transaction ID and reference after they pay. FIE flags anything missing, your office checks the money arrived, and only then is it recorded.'],
  ['wrench', 'Maintenance', 'Log repairs or let tenants report them with photos, set priorities and follow them through to the fix. Tenants see the progress.'],
  ['chart', 'Reports and dashboards', 'Collection, occupancy and outstanding rent in clear, animated charts, with tenant statements ready to print or send.'],
  ['home', 'An app with your logo', 'Add FIE or the tenant portal to a phone’s home screen or a computer’s desktop, and it carries your company’s logo.'],
  ['grid', 'On every device', 'The dashboard and the tenant portal both fit phones, tablets and laptops. Nothing to install.'],
  ['users', 'Your whole team', 'Managers, accounts, facility and maintenance officers, each with the access their role needs, for all properties or only some. Staff sign in with an email or a simple PIN. Every change is recorded.'],
];

const FAQ = [
  ['Who is FIE for?', 'Property companies, landlords, hostels and student housing, and owners of mixed-use or commercial buildings: anyone who lets homes, rooms, beds or shops and wants every tenant and payment in one place.'],
  ['Do my staff need to install anything?', 'No. FIE runs in the web browser on phones, tablets and computers. Team members sign in with your company’s name, their name and a PIN; on a shared device FIE signs them out when they leave it.'],
  ['Does FIE collect rent online?', 'No. FIE records the payments you receive, by cash, bank transfer or Mobile Money, issues the receipt and keeps every balance up to date. It does not take payments from tenants itself. In the portal, tenants see your Mobile Money number or bank account, pay you directly, then send you the transaction ID to confirm.'],
  ['What if a tenant forgets the transaction ID?', 'The portal reminds them before they send. If they still leave out the ID, the reference or the sender’s name, FIE flags the payment. Your office can fill in the details, ask the tenant, or mark it as not received. What the tenant owes only changes when your office records the payment.'],
  ['What can tenants do in their portal?', 'They see what they owe, the bills you send them, every receipt and their lease, see how to pay you and tell you when they have, report a repair with photos and follow it, and exchange messages with your office. They open a private link you send them and choose their own PIN. Each tenant sees only their own records, and you can turn access off at any time.'],
  ['Can I bill a tenant for something other than rent?', 'Yes. Write a bill with what it is for, the amount, a date to pay by and, if you like, a reference and a note. The tenant sees it in their portal and can send you the payment details from there. You can send it on WhatsApp too.'],
  ['Who sees a tenant’s message?', 'The colleagues it concerns. Messages about rent go to people with access to finance, repairs to people with access to maintenance, and so on, and staff limited to certain properties only see messages from tenants there. New messages show while FIE or the portal is open; there is no SMS or email alert.'],
  ['Which currency does FIE use?', 'Each company chooses its own currency when its workspace is set up, and all of its rent, payments and reports use it.'],
  ['Can I let a room by the bed?', 'Yes. A room can be split into beds, and each bed is let on its own lease to its own tenant, with its own rent.'],
  ['Is my company’s data private?', 'Yes. Each company has its own workspace that other companies cannot see, and within it people are only sent what their role and properties allow. Tenants see only their own records. Every change is recorded with who made it and when.'],
  ['Is my data backed up?', 'Yes. Each company is backed up separately: FIE keeps automatic restore points as you work, kept for 30 days, and the FIE team can take a copy at any time, keep it off-site, and restore one company without touching any other.'],
  ['Can one email run two companies?', 'No. Each email belongs to one company on FIE, so every account clearly belongs to one business. If an email is already in use, the request form asks you to use another one, and staff can join a new company only once their old company has removed them. The one exception is a trial: buy FIE with the same email and your trial company simply carries on.'],
  ['Can I try FIE first?', 'Yes. Request a demo and, once the FIE team approves it, you get your own company free for 15 days. After that it locks until you buy FIE; everything you entered is kept, and buying opens it again exactly as you left it.'],
  ['How do I get started?', 'Choose “Free 15-day trial” to try FIE with your own company, or “Buy FIE” to start for real. The FIE team gets in touch; once your request is approved, you get a link to set your password and open your company’s workspace.'],
  ['What happens when the trial ends?', 'On day 16 the trial company locks, but nothing is deleted. Request access with the same email to buy FIE: once it is approved, your company opens again exactly as you left it, with every property, tenant and payment you entered.'],
  ['Who sets everything up?', 'You choose: set it up yourself or with free guidance from the FIE team, or have the team enter all your properties, tenants and leases for you as a paid service.'],
  ['Can I bring in my existing records?', 'Yes. Download FIE’s Excel template, or use your own sheet, and import your units, tenants and leases in one go, or create a whole new property from a spreadsheet. FIE previews everything before saving, tidies dates, phone numbers and amounts, and suggests a fix for anything it can’t read.'],
  ['Can I send receipts on WhatsApp?', 'Yes. Receipts, tenant and deposit statements and balance reminders open in WhatsApp with the message already typed, from your own number. Nothing is sent until you press Send, and there is no SMS account to pay for.'],
  ['Will FIE carry my company’s name?', 'Yes. Add your logo, company name and registration number in Settings. They appear in your workspace, on your team’s sign-in page and on every receipt and statement. Your logo is also the icon when someone adds FIE or the tenant portal to their home screen. An iPhone keeps the icon it was added with, so after a new logo, remove the app and add it again.'],
];

// The hero: FIE on a desktop, a tablet and a phone, in the website's current
// theme. [device, picture, width, height, description]
const DEVICES = [
  ['desktop', 'overview', 1440, 900, 'The FIE overview on a desktop: rent collected, occupancy, overdue rent and what needs attention today (demonstration company)'],
  ['tablet', 'tablet-properties', 820, 1180, 'FIE on a tablet: every property with its occupancy and rent (demonstration company)'],
  ['phone', 'phone-finance', 585, 1266, 'FIE on a phone: rent charged and cash received this month (demonstration company)'],
];

/* ---- Drawn product pictures for the tiles (fictional demo data) ------- */

const FLOORS = [
  ['3', [['C-301', 'let'], ['C-302', 'let'], ['C-303', 'bed'], ['C-304', 'let'], ['C-305', 'vacant']]],
  ['2', [['B-201', 'let'], ['B-202', 'let'], ['B-203', 'let'], ['B-204', 'vacant'], ['B-205', 'let']]],
  ['1', [['A-101', 'let'], ['A-102', 'bed'], ['A-103', 'let'], ['A-104', 'let'], ['A-105', 'let']]],
];
const buildingArt = () => html`
  <div class="tile-art tile-art--building" aria-hidden="true">
    ${FLOORS.map(([n, rooms], i) => html`
      <div class="tile-floor" style="--i:${i}">
        <span class="tile-floor__n">Floor ${n}</span>
        ${rooms.map(([label, state]) => html`<span class="tile-room tile-room--${state}"><b>${label}</b><small>${state === 'let' ? 'Let' : state === 'bed' ? '4 beds' : 'Vacant'}</small></span>`)}
      </div>`)}
  </div>`;

const receiptArt = () => html`
  <div class="tile-art tile-art--receipt" aria-hidden="true">
    <div class="tile-receipt">
      <p class="tile-receipt__ok">${icon('checkCircle', 18)} Payment recorded</p>
      <p class="tile-receipt__amount">GH₵ 6,650.00</p>
      <dl>
        <dt>Tenant</dt><dd>Ama Boateng</dd>
        <dt>Unit</dt><dd>A-104</dd>
        <dt>Paid by</dt><dd>Mobile Money</dd>
        <dt>For</dt><dd>Rent, January</dd>
      </dl>
      <p class="tile-receipt__foot">${icon('receipt', 14)} Receipt RCT-0142</p>
    </div>
  </div>`;

const PHONE_ROWS = [['Ama Boateng', 'A-104', 'Paid', 'ok'], ['Kwesi Mensah', 'B-202', 'Due today', 'due'], ['Efua Asante', 'C-303 · Bed 2', 'Paid', 'ok'], ['Yaw Owusu', 'B-205', '12 days late', 'late'], ['Akosua Darko', 'A-101', 'Paid', 'ok']];
const phoneArt = () => html`
  <div class="tile-art tile-art--phone" aria-hidden="true">
    <div class="tile-phone">
      <div class="tile-phone__screen">
        <div class="tile-phone__top"><span>${brandLogo({ label: '' })}</span><i></i></div>
        <p class="tile-phone__title">Rent this month</p>
        <div class="tile-phone__ring"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5" /><circle class="is-value" cx="18" cy="18" r="15.5" pathLength="100" /></svg><b>76%</b></div>
        <ul>${PHONE_ROWS.map(([name, unit, status, tone]) => html`<li><span><b>${name}</b><small>${unit}</small></span><em class="is-${tone}">${status}</em></li>`)}</ul>
      </div>
    </div>
  </div>`;

const AGING = [['Due this week', 'GH₵ 18,400', 34, 'soon'], ['1–30 days', 'GH₵ 9,200', 58, 'late'], ['31–60 days', 'GH₵ 4,650', 30, 'later'], ['Over 60 days', 'GH₵ 2,100', 14, 'worst']];
const arrearsArt = () => html`
  <div class="tile-art tile-art--arrears" aria-hidden="true">
    ${AGING.map(([label, amount, w, tone], i) => html`
      <div class="tile-age" style="--w:${w}%; --i:${i}">
        <span class="tile-age__label">${label}</span>
        <span class="tile-age__bar"><i class="is-${tone}"></i></span>
        <b>${amount}</b>
      </div>`)}
  </div>`;

const BEDS = [['Bed 1', 'Efua A.', 'let'], ['Bed 2', 'Adwoa K.', 'let'], ['Bed 3', 'Vacant', 'vacant'], ['Bed 4', 'Abena O.', 'let']];
const bedsArt = () => html`
  <div class="tile-art tile-art--beds" aria-hidden="true">
    <div class="tile-bedroom">
      <p>Room C-303 <small>4 beds · 3 let</small></p>
      <div>${BEDS.map(([bed, who, state]) => html`<span class="tile-bed tile-bed--${state}">${icon('bed', 18)}<b>${bed}</b><small>${who}</small></span>`)}</div>
    </div>
  </div>`;

const TEAM = [['Owner', 'Everything, including billing and team'], ['Manager', 'Properties, tenants, rent and reports'], ['Maintenance officer', 'Repairs at their own properties']];
const teamArt = () => html`
  <div class="tile-art tile-art--team" aria-hidden="true">
    ${TEAM.map(([role, what], i) => html`<div class="tile-role" style="--i:${i}"><span class="tile-role__avatar">${role[0]}</span><span><b>${role}</b><small>${what}</small></span>${icon('lock', 15)}</div>`)}
  </div>`;

/** The big tiles: [id, tone, eyebrow, title, text, art, wide] */
const TILES = [
  ['buildings', 'dark', 'Buildings', 'Floor by floor.', 'Floors, rooms, flats and shops in their places. Same layout upstairs? Copy a floor in one click.', buildingArt, true],
  ['receipts', 'light', 'Payments', 'Receipts in seconds.', 'Record cash, bank or Mobile Money. FIE issues the receipt with your logo, updates the balance, and you send it on WhatsApp in one tap.', receiptArt],
  ['phone', 'light', 'Anywhere', 'Works on any phone.', 'Nothing to install. Your team opens FIE in the browser and signs in with a PIN.', phoneArt],
  ['arrears', 'dark', 'Arrears', 'Know who’s behind.', 'Every rent date is scheduled for the whole lease, so overdue rent sorts itself by age.', arrearsArt],
  ['beds', 'light', 'Hostels', 'Let rooms by the bed.', 'Each bed is its own unit, with its own tenant, lease and rent. Girls’, boys’ and mixed rooms are colour-coded.', bedsArt],
  ['team', 'light', 'Your team', 'The right access for everyone.', 'Owners, managers and staff each see only what their role allows. Every change is recorded.', teamArt, true],
];

/* ---- The tenant portal --------------------------------------------------- */

/** Pictures of the real portal with a made-up company, one set per theme: [file, alt] */
const PORTAL_SHOTS = [
  ['repairs', 'Repairs screen: repairs the tenant reported and how far each one is'],
  ['home', 'Home screen: a photo of the property, what the tenant owes, the rooms and the address'],
  ['pay', 'Make a payment screen: the company’s Mobile Money number, the name to check and the reference to use'],
];
const PORTAL_POINTS = [
  ['home', 'What they owe', 'Their balance, anything overdue, and your bills with the reason and reference.'],
  ['receipt', 'Every receipt', 'All their payments, with a receipt to print or save for each.'],
  ['wallet', 'How to pay you', 'Your Mobile Money number or bank account, step by step. Then they send the transaction ID for your office to confirm.'],
  ['wrench', 'Report a repair', 'They say what is wrong, add photos and follow it to the fix.'],
  ['message', 'Message the office', 'It reaches the right colleague, and the answer comes back in the portal.'],
  ['lock', 'A private link and PIN', 'Nothing to install. Each tenant sees only their own records.'],
];
/** The same portal on bigger screens, and a bill opened on a phone: [device, picture, width, height, alt] */
const PORTAL_DEVICES = [
  ['desktop', 'laptop', 1440, 900, 'The tenant portal on a laptop: the home, what is owed and a bill from the office'],
  ['tablet', 'tablet', 820, 1180, 'The tenant portal on a tablet'],
  ['phone', 'bill', 780, 1600, 'A bill on a phone: what it is for, the reference, the date to pay by and the office’s note'],
];
const portalSrc = (name) => `assets/images/home/portal-${name}${currentTheme() === 'dark' ? '-dark' : ''}.jpg`;

/* ---- Page ------------------------------------------------------------- */

const contactRows = () => [
  CONTACT.email && html`<li>${icon('mail', 16)}<a href="mailto:${CONTACT.email}">${CONTACT.email}</a></li>`,
  CONTACT.phone && html`<li>${icon('phone', 16)}<a href="tel:${CONTACT.phone.replace(/\s+/g, '')}">${CONTACT.phone}</a></li>`,
  CONTACT.whatsapp && html`<li>${icon('message', 16)}<a href="https://wa.me/${CONTACT.whatsapp.replace(/\D/g, '')}" rel="noopener" target="_blank">WhatsApp ${CONTACT.whatsapp}</a></li>`,
  CONTACT.location && html`<li>${icon('pin', 16)}<span>${CONTACT.location}</span></li>`,
].filter(Boolean);

const shotSrc = (name) => `assets/images/home/${name}${currentTheme() === 'dark' ? '-dark' : ''}.jpg`;

const NAV = [['benefits', 'Overview'], ['portal', 'Tenant portal'], ['features', 'Features'], ['how', 'How it works'], ['setup', 'Setup'], ['pricing', PLANS.some((p) => p.prices.length) ? 'Pricing' : 'What’s included'], ['faq', 'FAQ']];

let root = null;

/**
 * Show the website. signedIn: someone is signed in on this device, so the
 * buttons open their dashboard; who: 'console' when that is the FIE
 * developer account (it opens the FIE Console, not a company). Resolves with
 * 'signin', 'request' or 'signout'.
 */
export function showHome({ signedIn = false, who = '' } = {}) {
  return new Promise((resolve) => {
    root = document.createElement('div');
    root.className = 'home';
    const console_ = signedIn && who === 'console';
    const open = console_ ? 'Open FIE Console' : 'Open dashboard';
    const enter = signedIn ? open : 'Log in';
    const contacts = contactRows();
    const themeIcon = () => icon(currentTheme() === 'dark' ? 'sun' : 'moon', 18);
    const demo = (tone = '') => html`<a class="pill pill--outline ${tone}" href="/?demo" data-demo>Try the demo</a>`;
    const cta = (tone = '') => signedIn
      ? html`<button class="pill pill--primary ${tone}" type="button" data-choose="signin">${open}</button>${demo(tone)}`
      : html`<button class="pill pill--primary ${tone}" type="button" data-choose="request">Request a demo</button>${demo(tone)}`;
    mount(root, html`
      <header class="home-nav">
        <div class="home-nav__inner">
          <button class="home-nav__brand" type="button" data-scroll="top" aria-label="FIE, back to the top">${brandLogo({ label: '' })}</button>
          <nav class="home-nav__links" aria-label="Sections">
            ${NAV.map(([id, label]) => html`<button type="button" data-scroll="${id}">${label}</button>`)}
          </nav>
          <div class="home-nav__actions">
            <button class="home-nav__icon" type="button" data-theme-toggle aria-label="Switch between light and dark">${themeIcon()}</button>
            <a class="home-nav__link home-nav__demo" href="/?demo" data-demo>Live demo</a>
            <button class="home-nav__link" type="button" data-choose="signin">${enter}</button>
            ${signedIn ? '' : html`<button class="pill pill--primary pill--sm home-nav__cta" type="button" data-choose="request">Request a demo</button>`}
          </div>
        </div>
      </header>

      <main>
        <section class="home-hero">
          <div class="home-hero__text">
            <p class="home-hero__eyebrow">FIE · Property Management</p>
            <h1 class="home-hero__title"><span class="home-line">Every property.</span> <span class="home-line">Every tenant.</span> <span class="home-line"><span class="home-gradient">One calm place.</span></span></h1>
            <p class="home-hero__lede">Buildings, leases, rent, receipts, arrears and repairs, kept up to date for your whole team.</p>
            <div class="home-hero__cta">${cta('pill--lg')}</div>
            ${signedIn
              ? html`<p class="home-hero__demo">${console_ ? 'This device is signed in to the FIE developer account.' : 'You’re signed in on this device.'} Not you, or need a company account? <button type="button" data-choose="signout">Sign out</button>.</p>`
              : html`<p class="home-hero__demo">Or <button type="button" data-choose="signin">log in</button>. “Try the demo” needs no account and uses a made-up company.</p>`}
          </div>
          <div class="home-devices">
            ${DEVICES.map(([device, name, w, h, alt]) => html`
              <div class="home-device home-device--${device}">
                <div class="home-device__body"><img src="${shotSrc(name)}" alt="${alt}" width="${w}" height="${h}" decoding="async" ${device === 'desktop' ? html`fetchpriority="high"` : ''} data-shot="${name}"></div>
                ${device === 'desktop' ? html`<div class="home-device__stand" aria-hidden="true"></div>` : ''}
              </div>`)}
          </div>
        </section>

        <section class="home-tiles" id="home-benefits" aria-label="What FIE does">
          ${TILES.map(([id, tone, eyebrow, title, text, art, wide]) => html`
            <article class="tile tile--${tone} ${wide ? 'tile--wide' : ''}" id="tile-${id}">
              <div class="tile__text">
                <p class="tile__eyebrow">${eyebrow}</p>
                <h2 class="tile__title">${title}</h2>
                <p class="tile__sub">${text}</p>
              </div>
              ${art()}
            </article>`)}
        </section>

        <section class="home-band home-portal" id="home-portal" aria-labelledby="portal-title">
          <div class="home-wrap">
            <header class="home-head">
              <p class="home-portal__soon">Included with FIE</p>
              <h2 class="home-title" id="portal-title">A portal for your tenants.</h2>
              <p class="home-sub">Tenants check their rent, see how to pay, report repairs and write to your office from a phone, tablet or laptop.</p>
            </header>
            <div class="home-portal__phones">
              ${PORTAL_SHOTS.map(([name, alt]) => html`<div class="home-portal__phone"><img src="${portalSrc(name)}" alt="${alt}" width="780" height="1600" loading="lazy" decoding="async" data-portal-shot="${name}"></div>`)}
            </div>
            <ul class="home-portal__points">
              ${PORTAL_POINTS.map(([ic, title, text]) => html`<li>${icon(ic, 22)}<h3>${title}</h3><p>${text}</p></li>`)}
            </ul>
            <div class="home-devices home-portal__devices">
              ${PORTAL_DEVICES.map(([device, name, w, h, alt]) => html`
                <div class="home-device home-device--${device}">
                  <div class="home-device__body"><img src="${portalSrc(name)}" alt="${alt}" width="${w}" height="${h}" loading="lazy" decoding="async" data-portal-shot="${name}"></div>
                  ${device === 'desktop' ? html`<div class="home-device__stand" aria-hidden="true"></div>` : ''}
                </div>`)}
            </div>
            <p class="home-portal__note">The portal doesn’t take money: tenants pay you directly and your office confirms it. The screens show a made-up company.</p>
          </div>
        </section>

        <section class="home-band home-band--dark" id="home-features" aria-labelledby="features-title">
          <div class="home-wrap">
            <header class="home-head">
              <h2 class="home-title" id="features-title">Everything a lettings business runs on.</h2>
              <p class="home-sub">One place for the whole job, from the first viewing to the last receipt.</p>
            </header>
            <div class="home-features">
              ${FEATURES.map(([ic, title, text]) => html`
                <article class="home-feature">
                  <span class="home-feature__icon">${icon(ic, 22)}</span>
                  <h3>${title}</h3>
                  <p>${text}</p>
                </article>`)}
            </div>
          </div>
        </section>

        <section class="home-band home-band--grey" id="home-how" aria-labelledby="how-title">
          <div class="home-wrap">
            <header class="home-head">
              <h2 class="home-title" id="how-title">Up and running in four steps.</h2>
              <p class="home-sub">No installation. No technical setup.</p>
            </header>
            <ol class="home-steps">
              ${STEPS.map(([title, text], i) => html`
                <li class="home-step">
                  <span class="home-step__num">${i + 1}</span>
                  <h3>${title}</h3>
                  <p>${text}</p>
                </li>`)}
            </ol>
          </div>
        </section>

        <section class="home-band" id="home-setup" aria-labelledby="setup-title">
          <div class="home-wrap">
            <header class="home-head">
              <h2 class="home-title" id="setup-title">Set up your way.</h2>
              <p class="home-sub">Do it yourself, with us, or leave it to us.</p>
            </header>
            <div class="home-setup">
              ${SETUP.map(([title, tag, text, paid]) => html`
                <article class="home-setup__card">
                  <span class="home-setup__tag ${paid ? 'is-paid' : ''}">${tag}</span>
                  <h3>${title}</h3>
                  <p>${text}</p>
                </article>`)}
            </div>
          </div>
        </section>

        <section class="home-band home-band--grey" id="home-pricing" aria-labelledby="pricing-title">
          <div class="home-wrap">
            ${PLANS.map((p) => html`
              <article class="home-plan">
                <p class="home-plan__name">${p.name}</p>
                ${p.prices.length ? html`
                  <h2 class="sr-only" id="pricing-title">Pricing</h2>
                  <div class="home-plan__prices">
                    ${p.prices.map((o) => html`
                      <div class="home-plan__option">
                        <p class="home-plan__price"><span class="home-gradient">${o.amount}</span></p>
                        <p class="home-plan__alt">${o.per}</p>
                        ${o.note ? html`<p class="home-plan__save">${o.note}</p>` : ''}
                      </div>`)}
                  </div>` : html`
                  <h2 class="home-plan__price" id="pricing-title"><span class="home-gradient">Everything included</span></h2>
                  <p class="home-plan__alt">Try it free for 15 days, or request access and the FIE team will get back to you about pricing.</p>`}
                <p class="home-plan__for">${p.for}.</p>
                <ul class="home-plan__list">${p.features.map((f) => html`<li>${icon('checkCircle', 20)}<span>${f}</span></li>`)}</ul>
                <div class="home-plan__cta">
                  <button class="pill pill--primary pill--lg" type="button" data-choose="buy">Buy FIE</button>
                  <button class="pill pill--lg" type="button" data-choose="request">Free 15-day trial</button>
                </div>
              </article>`)}
          </div>
        </section>

        <section class="home-band" id="home-faq" aria-labelledby="faq-title">
          <div class="home-wrap home-faq-wrap">
            <header class="home-head">
              <h2 class="home-title" id="faq-title">Questions? Answers.</h2>
            </header>
            <div class="home-faq">
              ${FAQ.map(([q, a]) => html`
                <details class="home-faq__item">
                  <summary>${q}<span aria-hidden="true">${icon('plus', 20)}</span></summary>
                  <p>${a}</p>
                </details>`)}
            </div>
          </div>
        </section>

        <section class="home-final">
          <div class="home-wrap">
            <h2 class="home-final__title">Run your properties<br><span class="home-gradient">from one calm place.</span></h2>
            <p class="home-final__sub">${contacts.length ? 'Start a free 15-day trial, buy FIE, or get in touch.' : 'Start a free 15-day trial with your own company, or buy FIE. The FIE team will get back to you.'}</p>
            ${contacts.length ? html`<ul class="home-final__contact">${contacts}</ul>` : ''}
            <div class="home-final__cta">${cta('pill--lg pill--on-dark')}</div>
          </div>
        </section>
      </main>

      <footer class="home-foot">
        <div class="home-wrap">
          <div class="home-foot__top">
            <span class="home-foot__brand">${brandLogo({ label: '' })}</span>
            <nav aria-label="Sections">${NAV.map(([id, label]) => html`<button type="button" data-scroll="${id}">${label}</button>`)}<a href="/?demo" data-demo>Live demo</a><button type="button" data-choose="signin">${enter}</button></nav>
          </div>
          <p class="home-foot__legal">© ${new Date().getFullYear()} FIE${CONTACT.company ? ` · ${CONTACT.company}` : ''} · Property Management · A product of <a class="home-foot__maker" href="https://theimagedept.vercel.app" target="_blank" rel="noopener">TheImageDept</a></p>
        </div>
      </footer>`);
    document.body.append(root);
    // `page`, not `root`: root is cleared as the website closes, while late
    // events (a scroll still easing, a frame) can still arrive.
    const page = root;
    requestAnimationFrame(() => page.classList.add('is-in'));

    // Whatever changes the theme (the toggle, or the device when following
    // the system), the devices show FIE in the same theme.
    const themeWatch = new MutationObserver(() => {
      if (!page.isConnected) { themeWatch.disconnect(); return; }
      page.querySelectorAll('[data-shot]').forEach((img) => { img.src = shotSrc(img.dataset.shot); });
      page.querySelectorAll('[data-portal-shot]').forEach((img) => { img.src = portalSrc(img.dataset.portalShot); });
      const toggle = page.querySelector('[data-theme-toggle]');
      if (toggle) mount(toggle, themeIcon());
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // Animation (Motion): hidden by CSS until it plays, shown at once without it.
    const motionOn = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (motionOn) {
      page.classList.add('home--motion');
      waitForMotion().then((Motion) => {
        if (!page.isConnected) return;
        if (Motion) animatePage(page, Motion);
        else page.classList.remove('home--motion');
      });
    }

    page.addEventListener('click', (event) => {
      const scroll = event.target.closest('[data-scroll]');
      if (scroll) {
        const id = scroll.dataset.scroll;
        if (id === 'top') page.scrollTo({ top: 0, behavior: 'smooth' });
        else page.querySelector(`#home-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const theme = event.target.closest('[data-theme-toggle]');
      if (theme) {
        toggleTheme();
        mount(theme, themeIcon());
        return;
      }
      const choose = event.target.closest('[data-choose]');
      if (choose) { close(); resolve(choose.dataset.choose); }
    });
    page.addEventListener('scroll', () => page.classList.toggle('is-scrolled', page.scrollTop > 8), { passive: true });
  });
}

/* ---- Animation (Motion, assets/vendor/motion-15.0.2, MIT) -------------- */

/** Motion, once js/home-gate.js has loaded it (null if it doesn't arrive in time). */
function waitForMotion(limit = 2500) {
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      if (window.Motion?.animate) resolve(window.Motion);
      else if (performance.now() - started > limit) resolve(null);
      else setTimeout(tick, 40);
    };
    tick();
  });
}

const SPRING = { type: 'spring', stiffness: 120, damping: 22, mass: 1 };
const EASE = [0.22, 1, 0.36, 1];

function animatePage(page, { animate, scroll, stagger }) {
  const $$ = (sel, el = page) => [...el.querySelectorAll(sel)];
  // Play each part once, when it comes into view or has been scrolled past
  // (a jump with the End key or a far link still shows everything).
  const pending = [];
  const once = (target, play, amount = 0.25) => { pending.push({ target, play, amount }); };
  const check = () => {
    const h = page.clientHeight;
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const { target, play, amount } = pending[i];
      const r = target.getBoundingClientRect();
      if (r.top < h - Math.min(r.height, h) * amount) { pending.splice(i, 1); play(target); }
    }
    if (!pending.length) page.removeEventListener('scroll', onScroll);
  };
  let queued = false;
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; check(); }); } };
  const rise = (els, { delay = 0, y = 40, gap = 0.08, blur = true } = {}) => els.length && animate(els,
    { opacity: [0, 1], y: [y, 0], ...(blur ? { filter: ['blur(10px)', 'blur(0px)'] } : {}) },
    { ...SPRING, delay: stagger(gap, { startDelay: delay }) });

  // Hero: the headline line by line, then the words and buttons.
  rise($$('.home-hero__eyebrow'), { y: 16 });
  rise($$('.home-line'), { delay: 0.08, y: 56, gap: 0.12 });
  rise($$('.home-hero__lede, .home-hero__cta, .home-hero__demo'), { delay: 0.45, y: 24, gap: 0.1, blur: false });

  // The devices: the desktop rises, then the tablet and phone come in from the sides.
  $$('.home-devices').forEach((devices) => once(devices, () => {
    [['desktop', { y: [90, 0], scale: [0.94, 1] }, 0.5], ['tablet', { x: [-70, 0], y: [50, 0] }, 0.8], ['phone', { x: [70, 0], y: [50, 0] }, 0.95]].forEach(([device, from, delay]) => {
      animate(devices.querySelector(`.home-device--${device}`), { opacity: [0, 1], ...from }, { ...SPRING, delay });
    });
  }, devices.closest('.home-hero') ? 0 : 0.2));

  // Tiles: the tile, then its picture.
  $$('.tile').forEach((tile) => once(tile, () => {
    animate(tile, { opacity: [0, 1], y: [60, 0], scale: [0.97, 1] }, { ...SPRING });
    rise($$('.tile__eyebrow, .tile__title, .tile__sub', tile), { delay: 0.1, y: 24, gap: 0.07, blur: false });
    const rooms = $$('.tile-room', tile);
    if (rooms.length) animate(rooms, { opacity: [0, 1], scale: [0.6, 1] }, { type: 'spring', stiffness: 260, damping: 18, delay: stagger(0.03, { startDelay: 0.35, from: 'center' }) });
    $$('.tile-floor__n', tile).forEach((n, i) => animate(n, { opacity: [0, 1], x: [-12, 0] }, { duration: 0.6, delay: 0.4 + i * 0.1, ease: EASE }));
    $$('.tile-receipt, .tile-phone, .tile-bedroom', tile).forEach((card) => animate(card, { opacity: [0, 1], y: [120, 0], rotate: [-4, 0] }, { ...SPRING, delay: 0.3 }));
    const bars = $$('.tile-age__bar i', tile);
    if (bars.length) animate(bars, { scaleX: [0, 1] }, { duration: 1.2, ease: EASE, delay: stagger(0.12, { startDelay: 0.4 }) });
    rise($$('.tile-age, .tile-bed, .tile-role, .tile-phone li', tile), { delay: 0.45, y: 20, gap: 0.07, blur: false });
    const ring = tile.querySelector('.tile-phone__ring .is-value');
    if (ring) animate(0, 76, { duration: 1.6, delay: 0.7, ease: EASE, onUpdate: (v) => { ring.style.strokeDasharray = `${v} 100`; } });
  }, 0.2));

  // Section headings, features, steps, FAQ.
  $$('.home-head').forEach((head) => once(head, () => rise($$(':scope > *', head), { y: 36, gap: 0.1 })));
  const portal = page.querySelector('.home-portal__phones');
  if (portal) once(portal, () => rise($$('.home-portal__phone', portal), { y: 80, gap: 0.12, blur: false }), 0.15);
  const points = page.querySelector('.home-portal__points');
  if (points) once(points, () => rise($$('li', points), { y: 24, gap: 0.08, blur: false }));
  const features = page.querySelector('.home-features');
  if (features) once(features, () => {
    rise($$('.home-feature', features), { y: 40, gap: 0.06, blur: false });
    animate($$('.home-feature__icon', features), { scale: [0.4, 1], rotate: [-25, 0] }, { type: 'spring', stiffness: 220, damping: 14, delay: stagger(0.06, { startDelay: 0.15 }) });
  }, 0.15);
  const steps = page.querySelector('.home-steps');
  if (steps) once(steps, () => {
    rise($$('.home-step', steps), { y: 60, gap: 0.1, blur: false });
    animate($$('.home-step__num', steps), { opacity: [0, 1], y: [30, 0], scale: [0.7, 1] }, { type: 'spring', stiffness: 200, damping: 15, delay: stagger(0.1, { startDelay: 0.2 }) });
  });
  const setup = page.querySelector('.home-setup');
  if (setup) once(setup, () => rise($$('.home-setup__card', setup), { y: 50, gap: 0.1, blur: false }));
  const faq = page.querySelector('.home-faq');
  if (faq) once(faq, () => rise($$('.home-faq__item', faq), { y: 24, gap: 0.05, blur: false }), 0.15);

  // Pricing: the prices count up as they arrive.
  const plan = page.querySelector('.home-plan');
  if (plan) once(plan, () => {
    rise($$('.home-plan__name, .home-plan__price, .home-plan__alt, .home-plan__save, .home-plan__for', plan), { y: 30, gap: 0.08 });
    rise($$('.home-plan__list li', plan), { delay: 0.35, y: 16, gap: 0.04, blur: false });
    rise($$('.home-plan__cta', plan), { delay: 0.6, y: 20, gap: 0.08, blur: false });
    $$('.home-plan__price .home-gradient', plan).forEach((price) => {
      const final = price.textContent;
      const m = final.match(/^(\D*)([\d,]+)(.*)$/);
      if (!m) return;
      animate(0, Number(m[2].replace(/,/g, '')), {
        duration: 1.8, delay: 0.2, ease: EASE,
        onUpdate: (v) => { price.textContent = `${m[1]}${Math.round(v).toLocaleString('en-US')}${m[3]}`; },
        onComplete: () => { price.textContent = final; },
      });
    });
  }, 0.3);

  // The closing band.
  const final = page.querySelector('.home-final .home-wrap');
  if (final) once(final, () => {
    animate(final.querySelector('.home-final__title'), { opacity: [0, 1], scale: [0.9, 1], filter: ['blur(12px)', 'blur(0px)'] }, { ...SPRING });
    rise($$('.home-final__sub, .home-final__contact, .home-final__cta', final), { delay: 0.25, y: 24, gap: 0.1, blur: false });
  }, 0.3);

  // A gentle parallax on the big pictures.
  $$('.tile-art').forEach((art) => scroll(animate(art, { y: [40, -20] }, { ease: 'linear' }), { container: page, target: art.closest('.tile'), offset: ['start end', 'end start'] }));

  page.addEventListener('scroll', onScroll, { passive: true });
  check();
}

function close() {
  if (!root) return;
  const el = root;
  root = null;
  el.classList.add('is-leaving');
  // The splash shows again underneath (css/home.css) while the app loads.
  document.documentElement.removeAttribute('data-home');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => el.remove(), reduce ? 0 : 500);
}
