/**
 * The FIE website: the page at the main address, for everyone (js/home-gate.js
 * decides before the first paint; links into the app, sign-in, reset and
 * setup links and /admin skip it). A product site: what FIE does, how it
 * works, features, prices, questions. "Log in" / "Open dashboard" and
 * "Get started" resolve with 'signin' or 'request'; app.js then shows the
 * splash and opens the app, sign-in or the request form.
 *
 * The laptop picture (assets/images/home/) and the drawn pictures in the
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

/** The price list: one plan, everything included. (More plans would show side by side as tiers.) */
const PLANS = [
  {
    name: 'FIE Licence', for: 'Everything FIE does, for landlords and property companies of any size',
    price: 'GH₵ 15,000.00', alt: '$1,500.00', per: 'one payment · 3-year licence', featured: true,
    features: ['3-year licence', 'Unlimited users', 'Rent tracking and reports', 'Receipt generation', 'Technical support', 'Data storage', 'Backend maintenance', 'Cloud synchronisation', 'Online or in-person assisted setup'],
  },
];

/** Leave a value '' and it is not shown. */
const CONTACT = { company: '', email: '', phone: '', whatsapp: '', location: '' };

/* ---- Content -------------------------------------------------------- */


const STEPS = [
  ['Request access', 'Tell us your company’s name and how many properties you manage. The FIE team reviews every request.'],
  ['Set up your buildings', 'Add each building floor by floor. Same rooms on every floor? Set one and copy it up.'],
  ['Add tenants and leases', 'Register tenants and their leases. FIE schedules every rent date for the whole lease.'],
  ['Record rent, FIE does the rest', 'Payments, receipts, balances, arrears and reports stay up to date on their own.'],
];

const FEATURES = [
  ['building', 'Buildings, floor by floor', 'Floors, rooms, flats and shops in their places. Copy a floor upwards in one click.'],
  ['bed', 'Rooms let by the bed', 'Hostels and shared rooms: each bed is its own unit with its own tenant, lease and rent.'],
  ['lease', 'Tenants and leases', 'Profiles, lease terms, renewals and move-outs, with every rent date scheduled.'],
  ['wallet', 'Payments and receipts', 'Cash, bank and Mobile Money recorded and receipted, balances updated at once.'],
  ['alert', 'Arrears by age', 'Who is behind, by how much and for how long, so you know who to call first.'],
  ['coins', 'Deposits and expenses', 'Deposits held and returned properly; each property’s costs next to its income.'],
  ['wrench', 'Maintenance', 'Log repairs, set priorities and follow them through to the fix.'],
  ['chart', 'Reports and dashboards', 'Collection, occupancy and outstanding rent in clear, animated charts.'],
  ['users', 'Your whole team', 'Owners, managers and staff, each with the access their role needs.'],
];

const FAQ = [
  ['Who is FIE for?', 'Property companies, landlords, hostels and student housing, and owners of mixed-use or commercial buildings: anyone who lets homes, rooms, beds or shops and wants every tenant and payment in one place.'],
  ['Do my staff need to install anything?', 'No. FIE runs in the web browser on phones, tablets and computers. Team members sign in with your company’s name, their name and a PIN; on a shared device FIE signs them out when they leave it.'],
  ['Does FIE collect rent online?', 'No. FIE records the payments you receive, by cash, bank transfer or Mobile Money, issues the receipt and keeps every balance up to date. It does not take payments from tenants itself.'],
  ['Which currency does FIE use?', 'Each company chooses its own currency when its workspace is set up, and all of its rent, payments and reports use it.'],
  ['Can I let a room by the bed?', 'Yes. A room can be split into beds, and each bed is let on its own lease to its own tenant, with its own rent.'],
  ['Is my company’s data private?', 'Yes. Each company has its own workspace that other companies cannot see, and within it people see only what their role allows. Every change is recorded with who made it and when.'],
  ['How do I get started?', 'Request access with your company’s details. Once the FIE team approves it, you get an email to set your password and open your company’s workspace.'],
];

const SHOT = { src: 'assets/images/home/overview.jpg', alt: 'The FIE overview: rent collected, occupancy, overdue rent and what needs attention today (demonstration company)' };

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

const TEAM = [['Owner', 'Everything, including billing and team'], ['Manager', 'Properties, tenants, rent and reports'], ['Staff', 'Record payments and repairs']];
const teamArt = () => html`
  <div class="tile-art tile-art--team" aria-hidden="true">
    ${TEAM.map(([role, what], i) => html`<div class="tile-role" style="--i:${i}"><span class="tile-role__avatar">${role[0]}</span><span><b>${role}</b><small>${what}</small></span>${icon('lock', 15)}</div>`)}
  </div>`;

/** The big tiles: [id, tone, eyebrow, title, text, art, wide] */
const TILES = [
  ['buildings', 'dark', 'Buildings', 'Floor by floor.', 'Floors, rooms, flats and shops in their places. Same layout upstairs? Copy a floor in one click.', buildingArt, true],
  ['receipts', 'light', 'Payments', 'Receipts in seconds.', 'Record cash, bank or Mobile Money. FIE issues the receipt and updates the balance at once.', receiptArt],
  ['phone', 'light', 'Anywhere', 'Works on any phone.', 'Nothing to install. Your team opens FIE in the browser and signs in with a PIN.', phoneArt],
  ['arrears', 'dark', 'Arrears', 'Know who’s behind.', 'Every rent date is scheduled for the whole lease, so overdue rent sorts itself by age.', arrearsArt],
  ['beds', 'light', 'Hostels', 'Let rooms by the bed.', 'Each bed is its own unit, with its own tenant, lease and rent.', bedsArt],
  ['team', 'light', 'Your team', 'The right access for everyone.', 'Owners, managers and staff each see only what their role allows. Every change is recorded.', teamArt, true],
];

/* ---- Page ------------------------------------------------------------- */

const contactRows = () => [
  CONTACT.email && html`<li>${icon('mail', 16)}<a href="mailto:${CONTACT.email}">${CONTACT.email}</a></li>`,
  CONTACT.phone && html`<li>${icon('phone', 16)}<a href="tel:${CONTACT.phone.replace(/\s+/g, '')}">${CONTACT.phone}</a></li>`,
  CONTACT.whatsapp && html`<li>${icon('message', 16)}<a href="https://wa.me/${CONTACT.whatsapp.replace(/\D/g, '')}" rel="noopener" target="_blank">WhatsApp ${CONTACT.whatsapp}</a></li>`,
  CONTACT.location && html`<li>${icon('pin', 16)}<span>${CONTACT.location}</span></li>`,
].filter(Boolean);

const NAV = [['benefits', 'Overview'], ['features', 'Features'], ['how', 'How it works'], ['pricing', 'Pricing'], ['faq', 'FAQ']];

let root = null;

/**
 * Show the website. signedIn: someone is signed in on this device, so the
 * buttons open their dashboard. Resolves with 'signin' or 'request'.
 */
export function showHome({ signedIn = false } = {}) {
  return new Promise((resolve) => {
    root = document.createElement('div');
    root.className = 'home';
    const enter = signedIn ? 'Open dashboard' : 'Log in';
    const contacts = contactRows();
    const themeIcon = () => icon(currentTheme() === 'dark' ? 'sun' : 'moon', 18);
    const cta = (tone = '') => signedIn
      ? html`<button class="pill pill--primary ${tone}" type="button" data-choose="signin">Open dashboard</button>`
      : html`<button class="pill pill--primary ${tone}" type="button" data-choose="request">Get started</button>
        <button class="pill pill--outline ${tone}" type="button" data-choose="signin">Log in</button>`;
    mount(root, html`
      <header class="home-nav">
        <div class="home-nav__inner">
          <button class="home-nav__brand" type="button" data-scroll="top" aria-label="FIE, back to the top">${brandLogo({ label: '' })}</button>
          <nav class="home-nav__links" aria-label="Sections">
            ${NAV.map(([id, label]) => html`<button type="button" data-scroll="${id}">${label}</button>`)}
          </nav>
          <div class="home-nav__actions">
            <button class="home-nav__icon" type="button" data-theme-toggle aria-label="Switch between light and dark">${themeIcon()}</button>
            <button class="home-nav__link" type="button" data-choose="signin">${enter}</button>
            ${signedIn ? '' : html`<button class="pill pill--primary pill--sm home-nav__cta" type="button" data-choose="request">Get started</button>`}
          </div>
        </div>
      </header>

      <main>
        <section class="home-hero">
          <div class="home-hero__text">
            <p class="home-hero__eyebrow">FIE · Property Management</p>
            <h1 class="home-hero__title">Every property.<br>Every tenant.<br><span class="home-gradient">One calm place.</span></h1>
            <p class="home-hero__lede">Buildings, leases, rent, receipts, arrears and repairs, kept up to date for your whole team.</p>
            <div class="home-hero__cta">${cta('pill--lg')}</div>
          </div>
          <figure class="home-device">
            <div class="home-device__lid">
              <div class="home-device__screen">
                <img src="${SHOT.src}" alt="${SHOT.alt}" decoding="async" fetchpriority="high">
              </div>
            </div>
            <div class="home-device__base" aria-hidden="true"></div>
          </figure>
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

        <section class="home-band" id="home-pricing" aria-labelledby="pricing-title">
          <div class="home-wrap">
            ${PLANS.map((p) => html`
              <article class="home-plan">
                <p class="home-plan__name">${p.name}</p>
                <h2 class="home-plan__price" id="pricing-title"><span class="home-gradient">${p.price}</span></h2>
                <p class="home-plan__alt">${p.alt ? `${p.alt} · ` : ''}${p.per}</p>
                <p class="home-plan__for">${p.for}.</p>
                <ul class="home-plan__list">${p.features.map((f) => html`<li>${icon('checkCircle', 20)}<span>${f}</span></li>`)}</ul>
                <div class="home-plan__cta">
                  <button class="pill pill--primary pill--lg" type="button" data-choose="request">Get started</button>
                </div>
              </article>`)}
          </div>
        </section>

        <section class="home-band home-band--grey" id="home-faq" aria-labelledby="faq-title">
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
            <p class="home-final__sub">${contacts.length ? 'Get started, or get in touch.' : 'Request access with your company’s details and the FIE team will get back to you.'}</p>
            ${contacts.length ? html`<ul class="home-final__contact">${contacts}</ul>` : ''}
            <div class="home-final__cta">${cta('pill--lg pill--on-dark')}</div>
          </div>
        </section>
      </main>

      <footer class="home-foot">
        <div class="home-wrap">
          <div class="home-foot__top">
            <span class="home-foot__brand">${brandLogo({ label: '' })}</span>
            <nav aria-label="Sections">${NAV.map(([id, label]) => html`<button type="button" data-scroll="${id}">${label}</button>`)}<button type="button" data-choose="signin">${enter}</button></nav>
          </div>
          <p class="home-foot__legal">© ${new Date().getFullYear()} FIE${CONTACT.company ? ` · ${CONTACT.company}` : ''} · Property Management · A product of <a class="home-foot__maker" href="https://theimagedept.vercel.app" target="_blank" rel="noopener">TheImageDept</a></p>
        </div>
      </footer>`);
    document.body.append(root);
    // `page`, not `root`: root is cleared as the website closes, while late
    // events (a scroll still easing, a frame) can still arrive.
    const page = root;
    requestAnimationFrame(() => page.classList.add('is-in'));

    // Sections fade up as they scroll into view.
    const reveal = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-seen'); reveal.unobserve(e.target); } });
    }, { root: page, threshold: 0.12 }) : null;
    page.querySelectorAll('.home-hero__text, .home-device, .tile, .home-head, .home-step, .home-feature, .home-plan, .home-faq, .home-final .home-wrap').forEach((el) => {
      if (reveal) { el.classList.add('home-reveal'); reveal.observe(el); }
    });

    const sections = { benefits: '#home-benefits', how: '#home-how', features: '#home-features', pricing: '#home-pricing', faq: '#home-faq' };
    page.addEventListener('click', (event) => {
      const scroll = event.target.closest('[data-scroll]');
      if (scroll) {
        const id = scroll.dataset.scroll;
        if (id === 'top') page.scrollTo({ top: 0, behavior: 'smooth' });
        else page.querySelector(sections[id])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const theme = event.target.closest('[data-theme-toggle]');
      if (theme) { toggleTheme(); mount(theme, themeIcon()); return; }
      const choose = event.target.closest('[data-choose]');
      if (choose) { reveal?.disconnect(); close(); resolve(choose.dataset.choose); }
    });
    page.addEventListener('scroll', () => page.classList.toggle('is-scrolled', page.scrollTop > 8), { passive: true });
  });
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
