/**
 * Staff IDs: what a tenant compares with the person at the door. Everyone
 * gets one (ST-482913); the office may type its own work ID instead. Random,
 * so nobody can guess a colleague's. The server fills any that are missing
 * and never lets two people share one (migration 0033).
 */
export const STAFF_ID = /^[A-Z0-9][A-Z0-9 \-/.]{1,19}$/;
export const cleanStaffId = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
export function newStaffId(team = []) {
  const taken = new Set(team.map((m) => m.staffId));
  for (;;) {
    const id = `ST-${100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)}`;
    if (!taken.has(id)) return id;
  }
}
