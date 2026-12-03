// ONS Local Authority Districts (December 2025), in Government Statistical Service code order.
// https://ckan.publishing.service.gov.uk/dataset/local-authority-districts-december-2025-boundaries-uk-bfe
const londonBoroughs = [
  "City of London", "Barking and Dagenham", "Barnet", "Bexley", "Brent", "Bromley",
  "Camden", "Croydon", "Ealing", "Enfield", "Greenwich", "Hackney", "Hammersmith and Fulham",
  "Haringey", "Harrow", "Havering", "Hillingdon", "Hounslow", "Islington", "Kensington and Chelsea",
  "Kingston upon Thames", "Lambeth", "Lewisham", "Merton", "Newham", "Redbridge", "Richmond upon Thames",
  "Southwark", "Sutton", "Tower Hamlets", "Waltham Forest", "Wandsworth", "Westminster",
];

function boroughKey(name: string): string {
  return name.toLowerCase().replace(/^the\s+/, "").replace(/^(?:royal\s+|london\s+)?borough of\s+/, "")
    .replace(/\s+(?:borough\s+)?council$/, "").replace(/&/g, "and").replace(/[^a-z]/g, "");
}

const nameToIndex = new Map(londonBoroughs.map((name, index) => [boroughKey(name), index]));
nameToIndex.set("cityofwestminster", londonBoroughs.indexOf("Westminster"));
nameToIndex.set("kingston", londonBoroughs.indexOf("Kingston upon Thames"));
nameToIndex.set("haringay", londonBoroughs.indexOf("Haringey"));

export function londonBorough(name: string | null, code: string | null = null): { name: string | null; code: string | null } {
  const candidateCode = code?.toUpperCase() ?? name?.toUpperCase();
  const foundCode = candidateCode?.match(/^E090000(\d{2})$/);
  const byCode = foundCode ? Number(foundCode[1]) - 1 : -1;
  const byName = name ? nameToIndex.get(boroughKey(name)) ?? -1 : -1;
  const index = londonBoroughs[byCode] !== undefined ? byCode : byName;
  const officialName = londonBoroughs[index];
  return officialName !== undefined
    ? { name: officialName, code: `E090000${String(index + 1).padStart(2, "0")}` }
    : { name, code };
}
