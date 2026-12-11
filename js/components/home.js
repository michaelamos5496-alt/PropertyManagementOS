/**
 * The FIE home page: what FIE is, who it's for, pictures, prices and how
 * to get in touch. Shown to visitors who are signed out on a device where
 * nobody has used FIE yet (js/home-gate.js decides, before the first paint),
 * and at /?home. It resolves with what the visitor chose: 'signin' or
 * 'request'; app.js then opens that screen.
 *
 * The pictures (assets/images/home/) are of the fictional demonstration
 * company, Sankofa Homes (Demo), never of a real client.
 *
 * PRICES and CONTACT below are placeholders until the real details are
 * supplied: a plan without a price says "Price on request", and the contact
 * section only lists the details that are filled in.
 */

import { html, mount } from '../utils/dom.js';
import { icon } from './icons.js';
import { brandLogo } from './brand.js';

/* ---- To be supplied ------------------------------------------------- */

/** Plans, lowest first. price: e.g. 'GHS 500' with per: 'per month'; leave price '' for "Price on request". */
const PLANS = [
  { name: 'Starter', for: 'Landlords with a few properties', price: '', per: '', features: ['Properties, units and rooms', 'Tenants, leases and rent schedules', 'Payments and receipts', 'Arrears and follow-ups'] },
  { name: 'Business', for: 'Property companies with a team', price: '', per: '', featured: true, features: ['Everything in Starter', 'Team members with roles and PIN sign-in', 'Buildings floor by floor, beds as units', 'Deposits, expenses and reports'] },
  { name: 'Portfolio', for: 'Large portfolios, hostels and estates', price: '', per: '', features: ['Everything in Business', 'Many buildings and sites', 'Large teams across properties', 'Full activity history'] },
];

/** Leave a value '' and it is not shown. */
const CONTACT = { company: '', email: '', phone: '', whatsapp: '', location: '' };

/* ---- Content -------------------------------------------------------- */

const FEATURES = [
  ['building', 'Buildings, floor by floor', 'Add a building with its floors and rooms in one go, copy a floor upwards, and keep every flat, room and shop in its place.'],
  ['bed', 'Rooms let by the bed', 'Hostels and shared rooms: each bed is its own lettable unit with its own tenant, lease and rent.'],
  ['lease', 'Tenants and leases', 'Tenant profiles, lease terms, renewals and move-outs, with every rent date scheduled for the whole lease.'],
  ['receipt', 'Payments and receipts', 'Record cash, bank and mobile money payments. FIE issues the receipt and updates the balance straight away.'],
  ['alert', 'Arrears at a glance', 'See who is behind, by how much and for how long, and follow up before small debts become big ones.'],
  ['coins', 'Deposits and expenses', 'Hold and return deposits properly, and keep each property’s costs next to its income.'],
  ['wrench', 'Maintenance', 'Log repairs, set priorities, track them to the fix, and see what each property costs to keep.'],
  ['chart', 'Reports and dashboards', 'Collection, occupancy and outstanding rent in clear charts, for the month or the year.'],
  ['shield', 'Your team, safely', 'Roles for owners, managers and staff, PIN sign-in on shared devices, and a record of every change.'],
];

const AUDIENCES = [
  ['building', 'Property companies', 'Run every building and every tenant from one place, with your team working side by side.'],
  ['home', 'Landlords', 'From one house to a few blocks: know what is due, what is paid and what needs fixing.'],
  ['bed', 'Hostels and student housing', 'Let by the room or by the bed, with each occupant on their own lease.'],
  ['grid', 'Mixed-use and commercial', 'Shops, offices and flats in the same building, each with its own rent and terms.'],
];

const SHOTS = {
  overview: { src: 'assets/images/home/overview.jpg', alt: 'The FIE overview: rent collected, occupancy, overdue rent and what needs attention today' },
  property: { src: 'assets/images/home/property.jpg', alt: 'A building in FIE, floor by floor, with each room’s status' },
  finance: { src: 'assets/images/home/finance.jpg', alt: 'FIE’s financial overview with rent collected and outstanding' },
};

const shot = (s, cls = '') => html`
  <figure class="home-shot ${cls}">
    <div class="home-shot__bar" aria-hidden="true"><span></span><span></span><span></span></div>
    <img src="${s.src}" alt="${s.alt}" loading="lazy" decoding="async">
  </figure>`;

const contactRows = () => [
  CONTACT.email && html`<li>${icon('mail', 16)}<a href="mailto:${CONTACT.email}">${CONTACT.email}</a></li>`,
  CONTACT.phone && html`<li>${icon('phone', 16)}<a href="tel:${CONTACT.phone.replace(/\s+/g, '')}">${CONTACT.phone}</a></li>`,
  CONTACT.whatsapp && html`<li>${icon('message', 16)}<a href="https://wa.me/${CONTACT.whatsapp.replace(/\D/g, '')}" rel="noopener" target="_blank">WhatsApp ${CONTACT.whatsapp}</a></li>`,
  CONTACT.location && html`<li>${icon('pin', 16)}<span>${CONTACT.location}</span></li>`,
].filter(Boolean);

const NAV = [['features', 'Features'], ['who', 'Who it’s for'], ['pricing', 'Pricing'], ['about', 'About']];

let root = null;

/** Show the home page. Resolves with 'signin' or 'request'. */
export function showHome() {
  return new Promise((resolve) => {
    root = document.createElement('div');
    root.className = 'home';
    document.documentElement.setAttribute('data-signed-out', '');
    const year = new Date().getFullYear();
    const contacts = contactRows();
    mount(root, html`
      <header class="home-nav">
        <div class="home-nav__inner">
          <button class="home-nav__brand" type="button" data-scroll="top" aria-label="FIE, back to the top">${brandLogo({ label: '' })}</button>
          <nav class="home-nav__links" aria-label="Sections">
            ${NAV.map(([id, label]) => html`<button type="button" data-scroll="${id}">${label}</button>`)}
          </nav>
          <div class="home-nav__actions">
            <button class="btn btn--ghost" type="button" data-choose="signin">Sign in</button>
            <button class="btn btn--primary" type="button" data-choose="request">Request access</button>
          </div>
        </div>
      </header>

      <main id="home-top">
        <section class="home-hero">
          <div class="home-hero__text">
            <p class="home-eyebrow">Property Management</p>
            <h1 class="home-hero__title">Every property, tenant and payment, in one calm place.</h1>
            <p class="home-hero__lede">FIE runs the day-to-day of letting property: buildings and rooms, tenants and leases, rent and receipts, arrears, deposits and repairs, for property companies, landlords and hostels.</p>
            <div class="home-hero__cta">
              <button class="btn btn--primary btn--lg" type="button" data-choose="request">Request access ${icon('arrowRight', 16)}</button>
              <button class="btn btn--secondary btn--lg" type="button" data-choose="signin">Sign in</button>
            </div>
            <ul class="home-hero__points">
              <li>${icon('check', 15)} Works on phone, tablet and computer</li>
              <li>${icon('check', 15)} Rent in your company’s currency</li>
              <li>${icon('check', 15)} Every change recorded</li>
            </ul>
          </div>
          ${shot(SHOTS.overview, 'home-shot--hero')}
        </section>

        <section class="home-section" id="home-features" aria-labelledby="features-title">
          <p class="home-eyebrow">What FIE does</p>
          <h2 class="home-section__title" id="features-title">Everything a lettings business runs on</h2>
          <div class="home-features">
            ${FEATURES.map(([ic, title, text]) => html`
              <article class="home-feature">
                <span class="home-feature__icon">${icon(ic, 20)}</span>
                <h3>${title}</h3>
                <p>${text}</p>
              </article>`)}
          </div>
        </section>

        <section class="home-section home-split" aria-labelledby="floors-title">
          <div class="home-split__text">
            <p class="home-eyebrow">Buildings</p>
            <h2 class="home-section__title" id="floors-title">Set up a building in minutes</h2>
            <p>Say how many floors it has and which rooms are on each. If the floors are the same, set one and copy it up. Rooms let by the bed become separate beds, each with its own tenant.</p>
          </div>
          ${shot(SHOTS.property)}
        </section>

        <section class="home-section home-split home-split--flip" aria-labelledby="money-title">
          <div class="home-split__text">
            <p class="home-eyebrow">Money</p>
            <h2 class="home-section__title" id="money-title">Know what is paid and what is owed</h2>
            <p>Rent falls due on schedule. Payments are matched to what they pay, receipts are issued, and arrears are aged so you know who to call first.</p>
          </div>
          ${shot(SHOTS.finance)}
        </section>

        <section class="home-section" id="home-who" aria-labelledby="who-title">
          <p class="home-eyebrow">Who it’s for</p>
          <h2 class="home-section__title" id="who-title">Built for the way property is let</h2>
          <div class="home-audiences">
            ${AUDIENCES.map(([ic, title, text]) => html`
              <article class="home-audience">
                <span class="home-feature__icon">${icon(ic, 20)}</span>
                <h3>${title}</h3>
                <p>${text}</p>
              </article>`)}
          </div>
        </section>

        <section class="home-section" id="home-pricing" aria-labelledby="pricing-title">
          <p class="home-eyebrow">Pricing</p>
          <h2 class="home-section__title" id="pricing-title">Plans for every size of portfolio</h2>
          <div class="home-plans">
            ${PLANS.map((p) => html`
              <article class="home-plan ${p.featured ? 'home-plan--featured' : ''}">
                <h3 class="home-plan__name">${p.name}</h3>
                <p class="home-plan__for">${p.for}</p>
                <p class="home-plan__price">${p.price ? html`<strong>${p.price}</strong> <span>${p.per}</span>` : html`<strong>Price on request</strong>`}</p>
                <ul>${p.features.map((f) => html`<li>${icon('check', 15)} ${f}</li>`)}</ul>
                <button class="btn ${p.featured ? 'btn--primary' : 'btn--secondary'}" type="button" data-choose="request">Request access</button>
              </article>`)}
          </div>
        </section>

        <section class="home-section home-about" id="home-about" aria-labelledby="about-title">
          <div>
            <p class="home-eyebrow">About</p>
            <h2 class="home-section__title" id="about-title">About FIE</h2>
            <p>FIE is property management software for companies and landlords who let homes, rooms, beds and shops. Each company gets its own private workspace; the FIE team reviews every request to join before it is opened.</p>
          </div>
          <div class="home-contact">
            <h3>Get in touch</h3>
            ${CONTACT.company ? html`<p class="home-contact__company">${CONTACT.company}</p>` : ''}
            ${contacts.length ? html`<ul>${contacts}</ul>` : html`<p>Request access with your company’s details and the FIE team will contact you.</p>`}
            <button class="btn btn--primary" type="button" data-choose="request">Request access</button>
          </div>
        </section>
      </main>

      <footer class="home-foot">
        <span class="home-foot__brand">${brandLogo({ label: '' })}</span>
        <span>© ${year} FIE · Property Management</span>
        <button class="signin__link" type="button" data-choose="signin">Sign in</button>
      </footer>`);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add('is-in'));

    const sections = { top: root, features: '#home-features', who: '#home-who', pricing: '#home-pricing', about: '#home-about' };
    root.addEventListener('click', (event) => {
      const scroll = event.target.closest('[data-scroll]');
      if (scroll) {
        const id = scroll.dataset.scroll;
        if (id === 'top') root.scrollTo({ top: 0, behavior: 'smooth' });
        else root.querySelector(sections[id])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const choose = event.target.closest('[data-choose]');
      if (choose) { close(); resolve(choose.dataset.choose); }
    });
    root.addEventListener('scroll', () => root.classList.toggle('is-scrolled', root.scrollTop > 8), { passive: true });
  });
}

function close() {
  if (!root) return;
  const el = root;
  root = null;
  el.classList.add('is-leaving');
  document.documentElement.removeAttribute('data-home');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => el.remove(), reduce ? 0 : 400);
}
