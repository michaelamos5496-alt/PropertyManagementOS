/**
 * How a unit is called. A standalone house let to one tenant is a property
 * with a single unit labelled "Whole house": it is never "Unit …", and on its
 * own it goes by the property's name, so renaming the property is enough.
 */
export const WHOLE_HOUSE = 'Whole house';
export const isWhole = (label) => label === WHOLE_HOUSE;
/** "Unit A-101", or "Whole house". */
export const unitName = (label) => (isWhole(label) ? WHOLE_HOUSE : `Unit ${label}`);
/** "Unit A-101, Palm Court", or just "Palm House". */
export const homeName = (label, property) => (isWhole(label) ? property : `${unitName(label)}, ${property}`);
/** A house with one unit: shown as the house itself, without buildings, floors or unit tiles. */
export const isSingleHouse = (p) => p.type === 'house' && p.units?.length === 1 && !p.units[0].room;
