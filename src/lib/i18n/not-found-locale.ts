// Locale-aware copy + formatting helpers for the 404 page.
// Detection runs client-side only to avoid SSR/hydration mismatch.

export type NFLocale = "en" | "es" | "fr" | "de" | "pt" | "it" | "ja" | "nl" | "sv";

export type NFStrings = {
  lot: string;
  quips: string[];
  searchPlaceholder: string;
  searchAria: string;
  searchButton: string;
  exactMatch: string;
  viewListing: string;
  foundInDrops: string;
  openDrop: string;
  similarInCatalogue: string;
  checkAvailability: string;
  check: string;
  trending: string;
  hotInDrops: string;
  featured: string;
  featuredBadge: string;
  views: (n: number, formatted: string) => string;
  perMo: string;
  returnHome: string;
  browseDrops: string;
  redirecting: string;
};

const en: NFStrings = {
  lot: "Lot 404 · Withdrawn",
  quips: [
    "This lot never made it to the block.",
    "The paddle went up, but the address doesn't exist.",
    "No registrant. No reserve. No record.",
    "You've wandered off the auction floor.",
    "This URL is unregistered — like a good domain used to be.",
  ],
  searchPlaceholder: "Search a domain, e.g. example.com",
  searchAria: "Search for a domain",
  searchButton: "Search",
  exactMatch: "Exact match found",
  viewListing: "View listing",
  foundInDrops: "Found in today's drops",
  openDrop: "Open drop",
  similarInCatalogue: "Similar in the catalogue",
  checkAvailability: "While you're here — check availability",
  check: "Check",
  trending: "Trending domains",
  hotInDrops: "Hot in today's drops",
  featured: "Featured on the marketplace",
  featuredBadge: "Featured",
  views: (n, f) => `${f} view${n === 1 ? "" : "s"}`,
  perMo: "/mo",
  returnHome: "Return to the floor",
  browseDrops: "Browse today's drops",
  redirecting: "Redirecting…",
};

const es: NFStrings = {
  lot: "Lote 404 · Retirado",
  quips: [
    "Este lote nunca llegó al martillo.",
    "El mazo se levantó, pero la dirección no existe.",
    "Sin titular. Sin reserva. Sin registro.",
    "Te has salido de la sala de subastas.",
    "Esta URL está sin registrar — como los buenos dominios de antes.",
  ],
  searchPlaceholder: "Busca un dominio, p. ej. ejemplo.com",
  searchAria: "Buscar un dominio",
  searchButton: "Buscar",
  exactMatch: "Coincidencia exacta encontrada",
  viewListing: "Ver anuncio",
  foundInDrops: "Encontrado en los drops de hoy",
  openDrop: "Abrir drop",
  similarInCatalogue: "Similares en el catálogo",
  checkAvailability: "Ya que estás aquí — comprueba disponibilidad",
  check: "Comprobar",
  trending: "Dominios en tendencia",
  hotInDrops: "Lo más caliente en drops",
  featured: "Destacados en el marketplace",
  featuredBadge: "Destacado",
  views: (n, f) => `${f} vista${n === 1 ? "" : "s"}`,
  perMo: "/mes",
  returnHome: "Volver a la sala",
  browseDrops: "Ver los drops de hoy",
  redirecting: "Redirigiendo…",
};

const fr: NFStrings = {
  lot: "Lot 404 · Retiré",
  quips: [
    "Ce lot n'est jamais monté sur le podium.",
    "Le marteau s'est levé, mais l'adresse n'existe pas.",
    "Aucun titulaire. Aucun prix de réserve. Aucune trace.",
    "Vous vous êtes égaré hors de la salle des ventes.",
    "Cette URL n'est pas enregistrée — comme les bons domaines autrefois.",
  ],
  searchPlaceholder: "Rechercher un domaine, ex. exemple.com",
  searchAria: "Rechercher un domaine",
  searchButton: "Rechercher",
  exactMatch: "Correspondance exacte trouvée",
  viewListing: "Voir l'annonce",
  foundInDrops: "Trouvé dans les drops du jour",
  openDrop: "Ouvrir le drop",
  similarInCatalogue: "Similaires au catalogue",
  checkAvailability: "Pendant que vous êtes là — vérifiez la disponibilité",
  check: "Vérifier",
  trending: "Domaines tendance",
  hotInDrops: "En vogue dans les drops",
  featured: "En vedette sur le marché",
  featuredBadge: "En vedette",
  views: (n, f) => `${f} vue${n === 1 ? "" : "s"}`,
  perMo: "/mois",
  returnHome: "Retour à la salle",
  browseDrops: "Voir les drops du jour",
  redirecting: "Redirection…",
};

const de: NFStrings = {
  lot: "Los 404 · Zurückgezogen",
  quips: [
    "Dieses Los kam nie unter den Hammer.",
    "Der Hammer fiel, doch die Adresse existiert nicht.",
    "Kein Inhaber. Kein Mindestpreis. Kein Eintrag.",
    "Du hast das Auktionsparkett verlassen.",
    "Diese URL ist frei — wie es früher gute Domains waren.",
  ],
  searchPlaceholder: "Domain suchen, z. B. beispiel.de",
  searchAria: "Domain suchen",
  searchButton: "Suchen",
  exactMatch: "Genaue Übereinstimmung gefunden",
  viewListing: "Angebot ansehen",
  foundInDrops: "In den heutigen Drops gefunden",
  openDrop: "Drop öffnen",
  similarInCatalogue: "Ähnliches im Katalog",
  checkAvailability: "Wenn du schon hier bist — Verfügbarkeit prüfen",
  check: "Prüfen",
  trending: "Trend-Domains",
  hotInDrops: "Heißes aus den Drops",
  featured: "Empfohlen im Marktplatz",
  featuredBadge: "Empfohlen",
  views: (n, f) => `${f} Aufruf${n === 1 ? "" : "e"}`,
  perMo: "/Mon.",
  returnHome: "Zurück zum Saal",
  browseDrops: "Drops von heute ansehen",
  redirecting: "Weiterleitung…",
};

const pt: NFStrings = {
  lot: "Lote 404 · Retirado",
  quips: [
    "Este lote nunca chegou ao martelo.",
    "O martelo subiu, mas o endereço não existe.",
    "Sem titular. Sem reserva. Sem registo.",
    "Saiu do salão de leilões.",
    "Esta URL está livre — como os bons domínios de outrora.",
  ],
  searchPlaceholder: "Pesquise um domínio, ex. exemplo.com",
  searchAria: "Pesquisar um domínio",
  searchButton: "Pesquisar",
  exactMatch: "Correspondência exata encontrada",
  viewListing: "Ver anúncio",
  foundInDrops: "Encontrado nos drops de hoje",
  openDrop: "Abrir drop",
  similarInCatalogue: "Semelhantes no catálogo",
  checkAvailability: "Já que está aqui — verifique disponibilidade",
  check: "Verificar",
  trending: "Domínios em alta",
  hotInDrops: "Em alta nos drops",
  featured: "Em destaque no marketplace",
  featuredBadge: "Destaque",
  views: (n, f) => `${f} visualizaç${n === 1 ? "ão" : "ões"}`,
  perMo: "/mês",
  returnHome: "Voltar ao salão",
  browseDrops: "Ver drops de hoje",
  redirecting: "A redirecionar…",
};

const it: NFStrings = {
  lot: "Lotto 404 · Ritirato",
  quips: [
    "Questo lotto non è mai arrivato all'asta.",
    "Il martelletto è caduto, ma l'indirizzo non esiste.",
    "Nessun titolare. Nessuna riserva. Nessuna traccia.",
    "Ti sei allontanato dalla sala d'asta.",
    "Questa URL è libera — come i bei domini di una volta.",
  ],
  searchPlaceholder: "Cerca un dominio, es. esempio.com",
  searchAria: "Cerca un dominio",
  searchButton: "Cerca",
  exactMatch: "Corrispondenza esatta trovata",
  viewListing: "Vedi annuncio",
  foundInDrops: "Trovato nei drop di oggi",
  openDrop: "Apri drop",
  similarInCatalogue: "Simili nel catalogo",
  checkAvailability: "Già che sei qui — controlla disponibilità",
  check: "Controlla",
  trending: "Domini di tendenza",
  hotInDrops: "Caldi nei drop",
  featured: "In evidenza sul marketplace",
  featuredBadge: "In evidenza",
  views: (n, f) => `${f} visualizzazion${n === 1 ? "e" : "i"}`,
  perMo: "/mese",
  returnHome: "Torna in sala",
  browseDrops: "Vedi i drop di oggi",
  redirecting: "Reindirizzamento…",
};

const ja: NFStrings = {
  lot: "ロット 404 · 出品取消",
  quips: [
    "この出品は競売台に上がりませんでした。",
    "槌は振り上げられたが、アドレスは存在しません。",
    "登録者なし。留保価格なし。記録なし。",
    "オークション会場から迷い出たようです。",
    "このURLは未登録 — 良質なドメインがかつてそうだったように。",
  ],
  searchPlaceholder: "ドメインを検索(例: example.com)",
  searchAria: "ドメインを検索",
  searchButton: "検索",
  exactMatch: "完全一致が見つかりました",
  viewListing: "リストを見る",
  foundInDrops: "本日のドロップに見つかりました",
  openDrop: "ドロップを開く",
  similarInCatalogue: "カタログ内の類似",
  checkAvailability: "せっかくなので — 空き状況を確認",
  check: "確認",
  trending: "急上昇のドメイン",
  hotInDrops: "本日のドロップで注目",
  featured: "マーケットプレイスの注目",
  featuredBadge: "注目",
  views: (_n, f) => `${f} 回表示`,
  perMo: "/月",
  returnHome: "会場に戻る",
  browseDrops: "本日のドロップを見る",
  redirecting: "リダイレクト中…",
};

const nl: NFStrings = {
  lot: "Kavel 404 · Teruggetrokken",
  quips: [
    "Dit kavel haalde de veiling nooit.",
    "De hamer viel, maar het adres bestaat niet.",
    "Geen houder. Geen reserve. Geen record.",
    "Je bent buiten de veilingzaal beland.",
    "Deze URL is vrij — zoals goede domeinen ooit waren.",
  ],
  searchPlaceholder: "Zoek een domein, bv. voorbeeld.nl",
  searchAria: "Zoek een domein",
  searchButton: "Zoeken",
  exactMatch: "Exacte match gevonden",
  viewListing: "Bekijk aanbieding",
  foundInDrops: "Gevonden in de drops van vandaag",
  openDrop: "Open drop",
  similarInCatalogue: "Vergelijkbaar in de catalogus",
  checkAvailability: "Nu je hier bent — check beschikbaarheid",
  check: "Check",
  trending: "Trending domeinen",
  hotInDrops: "Hot in de drops",
  featured: "Uitgelicht op de marktplaats",
  featuredBadge: "Uitgelicht",
  views: (n, f) => `${f} weergave${n === 1 ? "" : "n"}`,
  perMo: "/mnd",
  returnHome: "Terug naar de zaal",
  browseDrops: "Bekijk drops van vandaag",
  redirecting: "Doorsturen…",
};

const sv: NFStrings = {
  lot: "Lott 404 · Återkallad",
  quips: [
    "Denna lott nådde aldrig klubban.",
    "Klubban höjdes, men adressen finns inte.",
    "Ingen innehavare. Ingen reservation. Ingen post.",
    "Du har vandrat bort från auktionsgolvet.",
    "Denna URL är oregistrerad — som bra domäner en gång var.",
  ],
  searchPlaceholder: "Sök en domän, t.ex. exempel.se",
  searchAria: "Sök en domän",
  searchButton: "Sök",
  exactMatch: "Exakt träff hittad",
  viewListing: "Visa annons",
  foundInDrops: "Hittad i dagens drops",
  openDrop: "Öppna drop",
  similarInCatalogue: "Liknande i katalogen",
  checkAvailability: "När du ändå är här — kolla tillgänglighet",
  check: "Kolla",
  trending: "Trendande domäner",
  hotInDrops: "Hett i dagens drops",
  featured: "Utvalda på marknaden",
  featuredBadge: "Utvald",
  views: (n, f) => `${f} visning${n === 1 ? "" : "ar"}`,
  perMo: "/mån",
  returnHome: "Åter till salen",
  browseDrops: "Se dagens drops",
  redirecting: "Omdirigerar…",
};

const STRINGS: Record<NFLocale, NFStrings> = { en, es, fr, de, pt, it, ja, nl, sv };
const SUPPORTED = Object.keys(STRINGS) as NFLocale[];

export function detectLocale(): NFLocale {
  if (typeof navigator === "undefined") return "en";
  const langs = (navigator.languages && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language || "en"]);
  for (const l of langs) {
    const base = l.toLowerCase().split("-")[0] as NFLocale;
    if (SUPPORTED.includes(base)) return base;
  }
  return "en";
}

export function detectBcp47(): string {
  if (typeof navigator === "undefined") return "en-US";
  return navigator.language || (navigator.languages?.[0] ?? "en-US");
}

export function getStrings(locale: NFLocale): NFStrings {
  return STRINGS[locale] ?? STRINGS.en;
}

export function fmtNumber(n: number, bcp47: string): string {
  try { return new Intl.NumberFormat(bcp47).format(n); }
  catch { return String(n); }
}

export function fmtCurrency(v: number, currency: string, bcp47: string): string {
  try {
    return new Intl.NumberFormat(bcp47, {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0,
    }).format(v);
  } catch {
    return `${currency || "USD"} ${Math.round(v).toLocaleString()}`;
  }
}
