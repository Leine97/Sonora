// Audiobookshelf metadata can contain ISO codes, locale tags or language names.
const names = new Map<string, string>();
for (const row of [
  "en eng english englisch",
  "de deu ger german deutsch",
  "fr fra fre french français französisch",
  "es spa spanish español spanisch",
  "it ita italian italiano italienisch",
  "pt por portuguese português portugiesisch",
  "nl nld dutch nederlands niederländisch",
  "pl pol polish polski polnisch",
  "ru rus russian русский russisch",
  "ja jpn japanese 日本語 japanisch",
  "ko kor korean 한국어 koreanisch",
  "zh zho chi chinese 中文 chinesisch",
  "sv swe swedish svenska",
  "da dan danish dansk",
  "fi fin finnish suomi",
  "no nor norwegian norsk",
  "cs ces cze czech čeština",
  "tr tur turkish türkçe",
  "uk ukr ukrainian українська",
  "ar ara arabic العربية",
  "hi hin hindi",
  "hu hun hungarian magyar",
]) {
  const [code, ...aliases] = row.split(" ");
  for (const alias of aliases) names.set(alias, code.toUpperCase());
}
export function languageCode(value: string) {
  const normalized = value.trim().toLowerCase();
  if (
    ["", "unknown", "und", "undefined", "n/a", "unbekannt"].includes(normalized)
  )
    return "";
  const key = normalized.split(/[-_( ]/)[0];
  return (
    names.get(key) || (/^[a-z]{2,3}$/.test(key) ? key.toUpperCase() : value)
  );
}
