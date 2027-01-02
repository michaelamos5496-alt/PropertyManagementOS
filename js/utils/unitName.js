/**
 * How a unit is called. A standalone house let to one tenant is a property
 * with a single unit labelled "Whole house": it is never "Unit …", and on its
 * own it goes by the property's name, so renaming the property is enough.
 */
export const WHOLE_HOUSE = 'Whole house';
export const isWhole = (label) => label === WHOLE_HOUSE;
/** A house in an estate is labelled "House 24" and goes by that. */
export const isHouseLabel = (label) => /^House \S/.test(label || '');
/** "Unit A-101", "House 24" or "Whole house". */
export const unitName = (label) => (isWhole(label) || isHouseLabel(label) ? label : `Unit ${label}`);
/** "Unit A-101, Palm Court", or just "Palm House". */
export const homeName = (label, property) => (isWhole(label) ? property : `${unitName(label)}, ${property}`);
/** An estate of houses, grouped by phase or street. One with multi-storey buildings keeps the ordinary structure. */
export const isEstate = (p) => p.type === 'townhouses' && (p.buildings || []).every((b) => (b.floors || []).length <= 1);
/** A house with one unit: shown as the house itself, without buildings, floors or unit tiles. */
export const isSingleHouse = (p) => p.type === 'house' && p.units?.length === 1 && !p.units[0].room;
