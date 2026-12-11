/**
 * The FIE website: the page at the main address, for everyone (js/home-gate.js
 * decides before the first paint; links into the app, sign-in, reset and
 * setup links and /admin skip it). A product site: what FIE does, how it
 * works, features, prices, questions. "Log in" / "Open dashboard" and
 * "Get started" resolve with 'signin' or 'request'; app.js then shows the
 * splash and opens the app, sign-in or the request form.
 *
 * Pictures (assets/images/home/) and the drawn cards in the hero use the
 * fictional demonstration company (Sankofa Homes), never a real client.
 *
 * PLANS and CONTACT below are placeholders until the real details are
 * supplied: a plan without a price says "Price on request", and the contact
 * section only lists the details that are filled in.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { brandLogo } from './brand.js';
import { currentTheme, toggleTheme } from '../utils/theme.js';

/* ---- To be supplied ------------------------------------------------- */

/** Plans as tiers, lowest first; each tier includes everything in the one before (includes). price: e.g. 'GHS 500' with per: 'per month'; leave price '' for "Price on request". */
const PLANS = [
  { name: 'Starter', for: 'Landlords with a few properties', price: '', per: '', features: ['Properties, units and rooms', 'Tenants, leases and rent schedules', 'Payments and receipts', 'Arrears and follow-ups'] },
  { name: 'Business', for: 'Property companies with a team', price: '', per: '', featured: true, includes: 'Starter', features: ['Team members with roles and PIN sign-in', 'Buildings floor by floor, beds as units', 'Deposits, expenses and reports'] },
  { name: 'Portfolio', for: 'Large portfolios, hostels and estates', price: '', per: '', includes: 'Business', features: ['Many buildings and sites', 'Large teams across properties', 'Full activity history'] },
];

/** Leave a value '' and it is not shown. */
const CONTACT = { company: '', email: '', phone: '', whatsapp: '', location: '' };

/* ---- Content -------------------------------------------------------- */

const BENEFITS = [
  ['checkCircle', 'Nothing slips through', 'Every rent date is scheduled for the whole lease, so you always know what is due, what is paid and who is behind.'],
  ['phone', 'Works on any phone', 'No app to install. Your team opens FIE in the browser on a phone, tablet or computer and signs in with a PIN.'],
  ['receipt', 'Receipts in seconds', 'Record cash, bank or Mobile Money and FIE issues the receipt and updates the balance straight away.'],
  ['shield', 'Your data, your company', 'Each company has its own private workspace. People see only what their role allows, and every change is recorded.'],
];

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

/* ---- Drawn product cards for the hero (fictional demo data) ----------- */

const ROOMS = [
  ['A-101', 'let'], ['A-102', 'let'], ['A-103', 'vacant'], ['A-104', 'let'],
  ['A-201', 'let'], ['A-202', 'bed'], ['A-203', 'let'], ['A-204', 'let'],
];
const heroArt = () => html`
  <div class="home-art" aria-hidden="true">
    <div class="home-art__card home-art__building">
      <div class="home-art__head">
        <span class="home-art__icon">${icon('building', 16)}</span>
        <span><strong>Cantonments Court</strong><small>Block A · 2 floors shown</small></span>
        <span class="home-art__pill">87% let</span>
      </div>
      <div class="home-art__rooms">
        ${ROOMS.map(([label, state]) => html`<span class="home-art__room home-art__room--${state}"><b>${label}</b><small>${state === 'let' ? 'Let' : state === 'bed' ? '4 beds' : 'Vacant'}</small></span>`)}
      </div>
      <div class="home-art__bar"><span style="--w:76%"></span></div>
      <p class="home-art__note">Rent collected this month <b>76%</b></p>
    </div>
    <div class="home-art__card home-art__receipt">
      <div class="home-art__receipt-head">${icon('checkCircle', 16)} Payment recorded</div>
      <dl>
        <dt>Tenant</dt><dd>Ama Boateng · A-104</dd>
        <dt>Paid by</dt><dd>Mobile Money</dd>
        <dt>For</dt><dd>Rent, January</dd>
      </dl>
      <p class="home-art__amount">GH₵ 6,650.00</p>
      <p class="home-art__receipt-foot">${icon('receipt', 14)} Receipt RCT-0142 issued</p>
    </div>
  </div>`;

/* ---- Page ------------------------------------------------------------- */

const contactRows = () => [
  CONTACT.email && html`<li>${icon('mail', 16)}<a href="mailto:${CONTACT.email}">${CONTACT.email}</a></li>`,
  CONTACT.phone && html`<li>${icon('phone', 16)}<a href="tel:${CONTACT.phone.replace(/\s+/g, '')}">${CONTACT.phone}</a></li>`,
  CONTACT.whatsapp && html`<li>${icon('message', 16)}<a href="https://wa.me/${CONTACT.whatsapp.replace(/\D/g, '')}" rel="noopener" target="_blank">WhatsApp ${CONTACT.whatsapp}</a></li>`,
  CONTACT.location && html`<li>${icon('pin', 16)}<span>${CONTACT.location}</span></li>`,
].filter(Boolean);

const NAV = [['benefits', 'Benefits'], ['how', 'How it works'], ['features', 'Features'], ['pricing', 'Pricing'], ['faq', 'FAQ']];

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
            ${signedIn ? '' : html`<button class="hbtn hbtn--primary home-nav__cta" type="button" data-choose="request">Get started</button>`}
          </div>
        </div>
      </header>

      <main>
        <section class="home-hero">
          <div class="home-hero__glow" aria-hidden="true"></div>
          <div class="home-wrap home-hero__grid">
            <div class="home-hero__text">
              <p class="home-badge">${icon('building', 15)} For property companies, landlords and hostels</p>
              <h1 class="home-hero__title">Every property, tenant and payment in <span class="home-gradient">one calm place</span></h1>
              <p class="home-hero__lede">Buildings and rooms, tenants and leases, rent, receipts, arrears and repairs: FIE keeps the whole lettings business up to date, so you always know what is due, what is paid and what needs doing.</p>
              <div class="home-hero__cta">
                ${signedIn
                  ? html`<button class="hbtn hbtn--primary hbtn--lg" type="button" data-choose="signin">Open dashboard ${icon('arrowRight', 16)}</button>`
                  : html`<button class="hbtn hbtn--primary hbtn--lg" type="button" data-choose="request">Get started ${icon('arrowRight', 16)}</button>
                    <button class="hbtn hbtn--outline hbtn--lg" type="button" data-choose="signin">Log in</button>`}
              </div>
              <p class="home-hero__small">Cash, bank and Mobile Money payments recorded and receipted.</p>
            </div>
            ${heroArt()}
          </div>
        </section>

        <section class="home-section" id="home-benefits" aria-labelledby="benefits-title">
          <div class="home-wrap">
            <header class="home-head">
              <p class="home-eyebrow">Why FIE</p>
              <h2 class="home-title" id="benefits-title">Built for the way property is let</h2>
              <p class="home-sub">You don’t need spreadsheets, notebooks and a pile of receipt books. You need one place your whole team can trust.</p>
            </header>
            <div class="home-grid home-grid--4">
              ${BENEFITS.map(([ic, title, text]) => html`
                <article class="home-card">
                  <span class="home-card__icon">${icon(ic, 20)}</span>
                  <h3>${title}</h3>
                  <p>${text}</p>
                </article>`)}
            </div>
          </div>
        </section>

        <section class="home-section home-section--tint" id="home-how" aria-labelledby="how-title">
          <div class="home-wrap">
            <header class="home-head">
              <p class="home-eyebrow">How it works</p>
              <h2 class="home-title" id="how-title">From your first building to your first receipt</h2>
              <p class="home-sub">Four steps. No installation, no technical setup.</p>
            </header>
            <ol class="home-steps">
              ${STEPS.map(([title, text], i) => html`
                <li class="home-step">
                  <span class="home-step__num">${String(i + 1).padStart(2, '0')}</span>
                  <h3>${title}</h3>
                  <p>${text}</p>
                </li>`)}
            </ol>
          </div>
        </section>

        <section class="home-section" id="home-features" aria-labelledby="features-title">
          <div class="home-wrap">
            <header class="home-head">
              <p class="home-eyebrow">Features</p>
              <h2 class="home-title" id="features-title">Everything a lettings business runs on</h2>
            </header>
            <figure class="home-shot">
              <div class="home-shot__bar" aria-hidden="true"><span></span><span></span><span></span></div>
              <img src="${SHOT.src}" alt="${SHOT.alt}" loading="lazy" decoding="async">
            </figure>
            <div class="home-grid home-grid--3">
              ${FEATURES.map(([ic, title, text]) => html`
                <article class="home-feature">
                  <span class="home-card__icon">${icon(ic, 18)}</span>
                  <div><h3>${title}</h3><p>${text}</p></div>
                </article>`)}
            </div>
          </div>
        </section>

        <section class="home-section home-section--tint" id="home-pricing" aria-labelledby="pricing-title">
          <div class="home-wrap">
            <header class="home-head">
              <p class="home-eyebrow">Pricing</p>
              <h2 class="home-title" id="pricing-title">Plans for every size of portfolio</h2>
            </header>
            <div class="home-grid home-grid--3 home-plans">
              ${PLANS.map((p, i) => html`
                <article class="home-plan ${p.featured ? 'home-plan--featured' : ''}" style="--tier:${i + 1}">
                  ${p.featured ? html`<span class="home-plan__tag">Most popular</span>` : ''}
                  <p class="home-plan__tier">
                    <span class="home-plan__bars" aria-hidden="true">${PLANS.map((_, j) => html`<i class="${j <= i ? 'is-on' : ''}"></i>`)}</span>
                    Tier ${i + 1}
                  </p>
                  <h3 class="home-plan__name">${p.name}</h3>
                  <p class="home-plan__for">${p.for}</p>
                  <p class="home-plan__price">${p.price ? html`<strong>${p.price}</strong> <span>${p.per}</span>` : html`<strong>Price on request</strong>`}</p>
                  ${p.includes ? html`<p class="home-plan__includes">Everything in ${p.includes}, plus:</p>` : html`<p class="home-plan__includes">Includes:</p>`}
                  <ul>${p.features.map((f) => html`<li>${icon('check', 15)} ${f}</li>`)}</ul>
                  <button class="hbtn ${p.featured ? 'hbtn--primary' : 'hbtn--outline'}" type="button" data-choose="request">Get started</button>
                </article>`)}
            </div>
          </div>
        </section>

        <section class="home-section" id="home-faq" aria-labelledby="faq-title">
          <div class="home-wrap home-faq-wrap">
            <header class="home-head">
              <p class="home-eyebrow">FAQ</p>
              <h2 class="home-title" id="faq-title">Questions, answered</h2>
            </header>
            <div class="home-faq">
              ${FAQ.map(([q, a]) => html`
                <details class="home-faq__item">
                  <summary>${q}<span aria-hidden="true">${icon('plus', 18)}</span></summary>
                  <p>${a}</p>
                </details>`)}
            </div>
          </div>
        </section>

        <section class="home-section">
          <div class="home-wrap">
            <div class="home-cta">
              <div>
                <h2>Ready to run your properties from one place?</h2>
                <p>${contacts.length ? 'Get started, or get in touch:' : 'Request access with your company’s details and the FIE team will get back to you.'}</p>
                ${contacts.length ? html`<ul class="home-cta__contact">${contacts}</ul>` : ''}
              </div>
              <div class="home-cta__actions">
                ${signedIn
                  ? html`<button class="hbtn hbtn--white hbtn--lg" type="button" data-choose="signin">Open dashboard</button>`
                  : html`<button class="hbtn hbtn--white hbtn--lg" type="button" data-choose="request">Get started</button>
                    <button class="hbtn hbtn--ghost-light hbtn--lg" type="button" data-choose="signin">Log in</button>`}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer class="home-foot">
        <div class="home-wrap home-foot__inner">
          <span class="home-foot__brand">${brandLogo({ label: '' })}</span>
          <span>© ${new Date().getFullYear()} FIE${CONTACT.company ? ` · ${CONTACT.company}` : ''} · Property Management · A product of <a class="home-foot__maker" href="https://theimagedept.vercel.app" target="_blank" rel="noopener">TheImageDept</a></span>
          <button class="home-nav__link" type="button" data-choose="signin">${enter}</button>
        </div>
      </footer>`);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add('is-in'));

    // Sections fade up as they scroll into view.
    const reveal = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-seen'); reveal.unobserve(e.target); } });
    }, { root, threshold: 0.12 }) : null;
    root.querySelectorAll('.home-head, .home-card, .home-step, .home-feature, .home-plan, .home-shot, .home-faq, .home-cta').forEach((el) => {
      if (reveal) { el.classList.add('home-reveal'); reveal.observe(el); }
    });

    const sections = { benefits: '#home-benefits', how: '#home-how', features: '#home-features', pricing: '#home-pricing', faq: '#home-faq' };
    root.addEventListener('click', (event) => {
      const scroll = event.target.closest('[data-scroll]');
      if (scroll) {
        const id = scroll.dataset.scroll;
        if (id === 'top') root.scrollTo({ top: 0, behavior: 'smooth' });
        else root.querySelector(sections[id])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const theme = event.target.closest('[data-theme-toggle]');
      if (theme) { toggleTheme(); mount(theme, themeIcon()); return; }
      const choose = event.target.closest('[data-choose]');
      if (choose) { reveal?.disconnect(); close(); resolve(choose.dataset.choose); }
    });
    root.addEventListener('scroll', () => root.classList.toggle('is-scrolled', root.scrollTop > 8), { passive: true });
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
