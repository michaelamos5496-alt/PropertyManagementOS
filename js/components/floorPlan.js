/**
 * Floor-by-floor editor: how many rooms of each kind (variant) are on each
 * floor of a building, with "same on every floor" and "same as the floor
 * below" so identical floors are filled in once.
 *
 *   const plan = createFloorPlan(host, { onChange });
 *   plan.set({ floors: 8, columns: [{ key, label, beds }], defaults });
 *   plan.values()  → [{ [key]: count }, …] one per floor, ground first
 *
 * Inputs have no name, so the plan never leaks into the surrounding form's
 * data; the caller sends plan.values() itself.
 */

import { html } from '../utils/dom.js';
import { icon } from './icons.js';

const FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor', 'Fifth floor', 'Sixth floor'];
export const floorName = (level, floors = 2) => (floors === 1 && level === 0 ? 'Ground level' : FLOOR_NAMES[level] || `Level ${level}`);

export function createFloorPlan(host, { onChange } = {}) {
  let floors = 0;
  let columns = [];
  let plan = [];
  let touched = false;
  let rowName = (level) => floorName(level, floors);
  let rowNote = () => '';

  const rowTotal = (row) => columns.reduce((n, c) => n + (Number(row[c.key]) || 0), 0);
  const bedsOf = (row) => columns.reduce((n, c) => n + (Number(row[c.key]) || 0) * Math.max(1, Number(c.beds) || 1), 0);
  const anyBeds = () => columns.some((c) => Number(c.beds) > 1);

  function render() {
    if (!floors || !columns.length) {
      host.innerHTML = String(html`<p class="meta">${columns.length ? 'Enter the number of floors to plan them.' : 'Name at least one kind of room or unit above to plan the floors.'}</p>`);
      return;
    }
    host.innerHTML = String(html`
      <div class="floor-plan__head">
        <div>
          <span class="floor-plan__title">Floor by floor</span>
          <span class="meta">How many of each are on every floor.</span>
        </div>
        <button class="btn btn--secondary btn--sm" type="button" data-plan-all ${floors < 2 ? 'disabled' : ''}>${icon('layers', 14)} Same as ground floor on every floor</button>
      </div>
      <div class="table-wrap table-wrap--flat floor-plan__wrap">
        <table class="table table--compact floor-plan__table">
          <thead><tr>
            <th scope="col">Floor</th>
            ${columns.map((c) => html`<th scope="col" class="num">${c.label || 'Unnamed'}${Number(c.beds) > 1 ? html`<span class="table__sub">${c.beds} beds each</span>` : ''}</th>`)}
            <th scope="col" class="num">Total</th>
            <th scope="col"><span class="sr-only">Copy</span></th>
          </tr></thead>
          <tbody>${plan.map((row, level) => html`
            <tr data-plan-row="${level}">
              <th scope="row" class="nowrap">${rowName(level)}${rowNote(level) ? html`<span class="table__sub">${rowNote(level)}</span>` : ''}</th>
              ${columns.map((c) => html`<td class="num"><input class="input input--sm num floor-plan__input" type="number" min="0" max="60" inputmode="numeric" value="${row[c.key] || 0}" data-plan-level="${level}" data-plan-key="${c.key}" aria-label="${c.label || 'Unnamed'} on the ${rowName(level).toLowerCase()}"></td>`)}
              <td class="num" data-plan-total="${level}">${rowTotal(row)}${anyBeds() ? html`<span class="table__sub">${bedsOf(row)} lettable</span>` : ''}</td>
              <td>${level ? html`<button class="btn btn--ghost btn--sm nowrap" type="button" data-plan-copy="${level}" title="Make this floor the same as the one below">${icon('arrowUp', 13)} Same as below</button>` : ''}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>`);
  }

  const totals = () => {
    let rooms = 0; let lettable = 0;
    for (const row of plan) { rooms += rowTotal(row); lettable += bedsOf(row); }
    return { rooms, lettable, beds: anyBeds() };
  };
  const changed = () => onChange?.(totals());

  host.addEventListener('input', (event) => {
    const input = event.target.closest('[data-plan-level]');
    if (!input) return;
    touched = true;
    const level = Number(input.dataset.planLevel);
    plan[level][input.dataset.planKey] = Math.max(0, Math.min(60, Math.floor(Number(input.value) || 0)));
    const cell = host.querySelector(`[data-plan-total="${level}"]`);
    if (cell) cell.innerHTML = String(html`${rowTotal(plan[level])}${anyBeds() ? html`<span class="table__sub">${bedsOf(plan[level])} lettable</span>` : ''}`);
    changed();
  });
  host.addEventListener('click', (event) => {
    const copy = event.target.closest('[data-plan-copy]');
    const all = event.target.closest('[data-plan-all]');
    if (!copy && !all) return;
    touched = true;
    if (all) plan = plan.map(() => ({ ...plan[0] }));
    else { const level = Number(copy.dataset.planCopy); plan[level] = { ...plan[level - 1] }; }
    render();
    changed();
  });

  return {
    /**
     * floors: number of floors; columns: [{ key, label, beds }];
     * defaults(floors, columns) → plan, used until the person edits the plan.
     * rowName(level), rowNote(level): optional label and small note per row.
     */
    set({ floors: f, columns: cols, defaults, rowName: names, rowNote: notes }) {
      if (names) rowName = names;
      if (notes) rowNote = notes;
      floors = Math.max(0, Math.min(40, Math.floor(Number(f) || 0)));
      columns = cols;
      if (!touched && defaults) plan = defaults(floors, columns);
      else {
        // Keep what was typed; new floors start like the one below.
        plan = Array.from({ length: floors }, (_x, level) => plan[level] || { ...(plan[level - 1] || plan.at(-1) || {}) });
      }
      plan = plan.map((row) => Object.fromEntries(columns.map((c) => [c.key, Number(row?.[c.key]) || 0])));
      render();
      changed();
    },
    values: () => plan.map((row) => ({ ...row })),
    totals,
    get touched() { return touched; },
  };
}
