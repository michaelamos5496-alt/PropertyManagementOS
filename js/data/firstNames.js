/**
 * Working out a tenant's gender from their name, for hostels (a room is girls,
 * boys or mixed by who lives in it). Common first names in Ghana: Akan day
 * names, Ewe, Ga and northern names, and the English and Muslim names people
 * use. Names given to both girls and boys (Nana, Selorm, Justice, Peace …) are
 * left out on purpose: FIE only guesses when the name is clear, and a gender
 * chosen by hand on the tenant always wins.
 */

const FEMALE = `
akosua adwoa adjoa ajoa abena abenaa akua yaa afua afia efua efia ama esi ekua aba araba adoma maame
akos dzifa enyonam abla adzo ayele afi naa korkor dede adjeley ayorkor lamiley momo kakra
fatima fatimah amina aminatu mariam mariama maryam zainab hawa ayisha aisha asana sana rahinatu rukaya safiya
mary grace abigail esther elizabeth comfort gifty joyce mercy patience priscilla rebecca ruth sarah vida
victoria linda jennifer janet juliet juliana josephine faustina doris dorcas diana deborah cynthia christiana
christabel charlotte barbara angela agnes adelaide alice anita ann anne anna belinda benedicta bernice beatrice
dorothy edith elsie emelia emilia eunice evelyn felicia florence georgina gladys hannah helena irene jessica
joana joanna joan lydia lilian lois margaret martha matilda monica naomi nancy olivia pamela philomena
rachael rachel regina rita rose rosemary sandra sharon sophia stella susan theresa vanessa veronica winifred
yvonne hagar princess millicent leticia lucy portia ophelia salomey selina sylvia tina vivian wilhelmina
nana-ama nana-akua nana-yaa
`;

const MALE = `
kwasi kwesi akwasi kwadwo kojo jojo kwabena kobby ebo kwaku kweku yaw ekow kofi fiifi kwame kwamena kwami
kodzo kossi komla elikem edem nii
abdul abdulai mohammed muhammad mohamed ibrahim issah alhassan abubakar yakubu iddrisu iddrisu mustapha seidu
sulemana osman yusif yussif adam amadu hamza ismail rashid
john michael emmanuel samuel daniel david joseph isaac francis richard prince kingsley godfred stephen eric
ebenezer collins benjamin joshua peter paul james george frank patrick bright nathaniel solomon felix gideon
jonathan kelvin kevin charles albert alfred augustine bernard dennis derrick desmond edward elvis enoch ernest
evans fred frederick gabriel henry jacob jeffrey kenneth lawrence mark martin matthew moses nicholas philip
raymond robert ronald seth simon theophilus thomas timothy victor vincent william andrews andrew anthony
christopher clement cyril dominic edmund emmanuel godwin gilbert harrison isaiah jerry kwabla maxwell nelson
obed reginald rexford richmond sammy silas sylvester wilson
`;

const female = new Set(FEMALE.split(/\s+/).filter(Boolean));
const male = new Set(MALE.split(/\s+/).filter(Boolean));

const TITLES = {
  mr: 'male', sir: 'male', master: 'male', alhaji: 'male', nii: 'male',
  mrs: 'female', ms: 'female', miss: 'female', madam: 'female', maame: 'female', hajia: 'female', naa: 'female',
};

/**
 * 'female' or 'male' when the name makes it clear, else ''. Looks at a title
 * first (Mr, Mrs, Madam, Alhaji, Hajia …), then the given names: every
 * recognised name must agree. The surname (the last word of three or more,
 * or of two when the first is known) doesn't decide it.
 */
export function genderFromName(name) {
  const words = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s'-]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const title = TITLES[words[0].replace(/\.$/, '')];
  if (title && words[0] !== 'nii' && words[0] !== 'naa' && words[0] !== 'maame') return title;
  const given = words.length > 2 ? words.slice(0, -1) : words;
  const found = new Set();
  for (const w of given) {
    if (female.has(w)) found.add('female');
    if (male.has(w)) found.add('male');
  }
  return found.size === 1 ? [...found][0] : '';
}
