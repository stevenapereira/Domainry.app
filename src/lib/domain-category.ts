// Semantic domain classifier: infers a category from the SLD via keyword
// matching, then returns a matched icon + palette + font. Falls back to a
// deterministic initials monogram (e.g. "MS" for marcellosingh) when no
// category hits and the SLD looks like a personal/compound name.
import {
  Anchor, Baby, Beer, Bike, Bitcoin, Book, Brush, Camera, Car, Cat, ChefHat,
  Church, Cloud, Code2, Coffee, Compass, Cpu, Crown, Diamond, Dog, Dumbbell,
  Feather, Film, Flame, Flower2, Gamepad2, Gem, Ghost, Gift, Globe, GraduationCap,
  Guitar, Hammer, Heart, Home, IceCream, Landmark, Leaf, Lightbulb, LineChart,
  MapPin, Martini, Megaphone, MicVocal, Mountain, Music, Palette, PawPrint, Pill,
  Pizza, Plane, Radio, Rocket, Scissors, ShieldCheck, ShoppingBag, Shirt, Sparkles,
  Stethoscope, Sun, Swords, Target, Tent, TreePine, Trophy, Truck, Tv, Utensils,
  Waves, Wine, Wrench, Zap, type LucideIcon,
} from "lucide-react";

// Curated icon library exposed to admin overrides. Keeps the picker
// deterministic and lets us serialize a choice as a stable string key.
export const ICON_LIBRARY: Record<string, LucideIcon> = {
  Anchor, Baby, Beer, Bike, Bitcoin, Book, Brush, Camera, Car, Cat, ChefHat,
  Church, Cloud, Code2, Coffee, Compass, Cpu, Crown, Diamond, Dog, Dumbbell,
  Feather, Film, Flame, Flower2, Gamepad2, Gem, Ghost, Gift, Globe, GraduationCap,
  Guitar, Hammer, Heart, Home, IceCream, Landmark, Leaf, Lightbulb, LineChart,
  MapPin, Martini, Megaphone, MicVocal, Mountain, Music, Palette, PawPrint, Pill,
  Pizza, Plane, Radio, Rocket, Scissors, ShieldCheck, ShoppingBag, Shirt, Sparkles,
  Stethoscope, Sun, Swords, Target, Tent, TreePine, Trophy, Truck, Tv, Utensils,
  Waves, Wine, Wrench, Zap,
};

// Font stacks exposed to admin overrides. Same shape as the internal
// per-category stacks; keyed by a stable id so we can persist it.
export const FONT_LIBRARY: Record<string, { className: string; label: string }> = {
  "serif-italic":       { className: "font-serif italic",                                label: "Editorial italic" },
  "serif-bold":         { className: "font-serif font-bold tracking-tight",              label: "Signature serif" },
  "serif-black-italic": { className: "font-serif font-black italic",                     label: "Trattoria italic" },
  "serif-tight":        { className: "font-serif tracking-tight",                        label: "Classic serif" },
  "sans-black":         { className: "font-sans font-black tracking-tighter",            label: "Grotesque black" },
  "sans-black-caps":    { className: "font-sans font-black uppercase tracking-tight",    label: "Stadium block" },
  "sans-light-caps":    { className: "font-sans font-light uppercase tracking-widest",   label: "Broadcast caps" },
  "sans-italic":        { className: "font-sans italic font-semibold",                   label: "Sans italic" },
  "mono-tight":         { className: "font-mono tracking-tight",                         label: "System mono" },
  "mono-caps":          { className: "font-mono uppercase tracking-widest text-[0.9em]", label: "Vault mono" },
};

export type StyleOverride = {
  icon?: string | null;       // key into ICON_LIBRARY; empty = use monogram
  font?: string | null;       // key into FONT_LIBRARY
  hue?: number | null;        // 0-360
  saturation?: number | null; // 0-100
  monogram?: string | null;   // 1-3 chars
};

export type CategoryKey =
  | "football" | "sports" | "fitness" | "outdoors" | "travel" | "auto"
  | "tools" | "home" | "tech" | "crypto" | "finance" | "startup"
  | "food" | "coffee" | "pizza" | "drinks" | "wine" | "sweets"
  | "fashion" | "beauty" | "jewelry" | "pets" | "kids" | "family"
  | "music" | "gaming" | "film" | "media" | "photo" | "art"
  | "health" | "wellness" | "education" | "nature" | "spiritual"
  | "security" | "shopping" | "realestate" | "rocket" | "luxury"
  | "initials";

export type CategoryDef = {
  key: string;
  label: string;
  icon_key: string;        // key into ICON_LIBRARY (must exist)
  hue: number;             // 0-360
  saturation: number;      // 0-100
  font_key: string;        // key into FONT_LIBRARY
  keywords: string[];
  sort_order?: number;
  enabled?: boolean;
};

type Cat = {
  key: CategoryKey | string;
  label: string;
  icon: LucideIcon;
  hue: number;
  saturation: number;
  fontClass: string;
  fontLabel: string;
  keywords: string[];
};

// Map a legacy inline definition (icon + fontClass) to a font_key by
// finding the FONT_LIBRARY entry with the same className. Used to
// derive DEFAULT_CATEGORY_DEFS from the hardcoded CATEGORIES.
export function fontKeyFor(className: string): string {
  const hit = Object.entries(FONT_LIBRARY).find(([, v]) => v.className === className);
  return hit ? hit[0] : "sans-black";
}

export function iconKeyFor(icon: LucideIcon): string {
  const hit = Object.entries(ICON_LIBRARY).find(([, v]) => v === icon);
  return hit ? hit[0] : "Sparkles";
}


// Order matters: earlier entries win when multiple keywords match.
const CATEGORIES: Cat[] = [
  { key: "football", label: "Football", icon: Trophy, hue: 130, saturation: 55,
    fontClass: "font-sans font-black uppercase tracking-tight", fontLabel: "Stadium block",
    keywords: ["football","soccer","fc","united","kicks","kick","goal","stadium","pitch","league","cup","derby","matchday","striker","midfield","keeper"] },
  { key: "sports", label: "Sports", icon: Target, hue: 8, saturation: 70,
    fontClass: "font-sans font-black italic uppercase tracking-tight", fontLabel: "Athletic italic",
    keywords: ["sport","sports","athlete","athletic","team","coach","training","game","games","match","tennis","golf","basket","baseball","hockey","cricket","rugby","boxing","mma","fight","race","racing"] },
  { key: "fitness", label: "Fitness", icon: Dumbbell, hue: 350, saturation: 70,
    fontClass: "font-sans font-black uppercase tracking-widest", fontLabel: "Gym caps",
    keywords: ["gym","fit","fitness","muscle","lift","lifter","strong","strength","cardio","hiit","crossfit","workout","yoga","pilates","run","runner","runners"] },
  { key: "outdoors", label: "Outdoors", icon: Tent, hue: 90, saturation: 40,
    fontClass: "font-serif font-bold tracking-tight", fontLabel: "Field serif",
    keywords: ["camp","camping","hike","hiking","trail","trails","outdoor","outdoors","tent","backpack","wild","wilderness","forest","mountain","mountains","stone","rock","rocks","cold","summit","peak","ridge","cabin","gear"] },
  { key: "travel", label: "Travel", icon: Plane, hue: 200, saturation: 65,
    fontClass: "font-serif italic", fontLabel: "Voyage italic",
    keywords: ["travel","trip","trips","journey","voyage","fly","flight","flights","tour","tours","holiday","vacation","escape","nomad","wander","atlas","world","global","abroad"] },
  { key: "auto", label: "Auto", icon: Car, hue: 0, saturation: 0,
    fontClass: "font-sans font-black uppercase tracking-tight", fontLabel: "Motor block",
    keywords: ["car","cars","auto","autos","motor","moto","drive","driver","garage","wheels","tyre","tire","engine","turbo","speed","rally"] },
  { key: "tools", label: "Tools", icon: Wrench, hue: 30, saturation: 60,
    fontClass: "font-sans font-black uppercase tracking-tight", fontLabel: "Workshop block",
    keywords: ["tool","tools","toolbox","hammer","wrench","fix","fixer","repair","build","builder","builders","construct","construction","carpenter","plumb","plumber","hardware","workshop","forge","weld"] },
  { key: "home", label: "Home", icon: Home, hue: 20, saturation: 45,
    fontClass: "font-serif tracking-tight", fontLabel: "Homestead serif",
    keywords: ["home","house","houses","haus","interior","decor","furniture","kitchen","bath","garden","gardens","reno","renovation"] },
  { key: "realestate", label: "Real estate", icon: Landmark, hue: 210, saturation: 30,
    fontClass: "font-serif font-bold tracking-tight", fontLabel: "Ledger serif",
    keywords: ["estate","estates","realty","properties","property","homes","land","lands","rent","rental","lease","broker","listing","listings","apartments"] },
  { key: "crypto", label: "Crypto", icon: Bitcoin, hue: 42, saturation: 90,
    fontClass: "font-mono uppercase tracking-widest text-[0.9em]", fontLabel: "Chain mono",
    keywords: ["crypto","coin","coins","token","tokens","chain","block","blockchain","btc","eth","sol","defi","dao","nft","web3","wallet","mint","stake","staking","ledger","yield"] },
  { key: "finance", label: "Finance", icon: LineChart, hue: 150, saturation: 45,
    fontClass: "font-serif font-bold tracking-tight", fontLabel: "Ticker serif",
    keywords: ["bank","banking","finance","financial","capital","fund","funds","invest","investor","invested","trade","trader","trading","stock","stocks","equity","wealth","money","pay","pays","payments","credit","loan","loans","mortgage","tax","taxes","fintech"] },
  { key: "startup", label: "Startup", icon: Zap, hue: 250, saturation: 70,
    fontClass: "font-sans font-black tracking-tighter", fontLabel: "Grotesque black",
    keywords: ["labs","lab","studio","studios","works","factory","forge","co","hq","group","ventures","venture","holdings"] },
  { key: "tech", label: "Tech", icon: Cpu, hue: 212, saturation: 75,
    fontClass: "font-mono tracking-tight", fontLabel: "System mono",
    keywords: ["tech","technology","ai","gpt","ml","data","cloud","cyber","code","coder","coding","dev","devs","developer","engineer","engineering","stack","api","apis","saas","platform","compute","server","servers","robot","robotics","quantum","neural"] },
  { key: "security", label: "Security", icon: ShieldCheck, hue: 220, saturation: 40,
    fontClass: "font-mono uppercase tracking-widest text-[0.9em]", fontLabel: "Vault mono",
    keywords: ["secure","security","shield","guard","guardian","protect","protection","defense","defence","vault","safe","trust","trusted","auth","identity","privacy"] },
  { key: "rocket", label: "Space", icon: Rocket, hue: 260, saturation: 65,
    fontClass: "font-sans font-black tracking-tighter", fontLabel: "Orbit black",
    keywords: ["rocket","space","cosmic","cosmos","nebula","orbit","launch","launcher","mars","luna","nova","stellar"] },
  { key: "coffee", label: "Coffee", icon: Coffee, hue: 25, saturation: 55,
    fontClass: "font-serif italic", fontLabel: "Cafe italic",
    keywords: ["coffee","cafe","café","espresso","latte","brew","brewed","roast","roastery","barista","bean","beans"] },
  { key: "pizza", label: "Pizza", icon: Pizza, hue: 12, saturation: 75,
    fontClass: "font-serif font-black italic", fontLabel: "Trattoria italic",
    keywords: ["pizza","pizzeria","slice","napoli","forno","dough"] },
  { key: "food", label: "Food", icon: Utensils, hue: 15, saturation: 65,
    fontClass: "font-serif italic", fontLabel: "Kitchen italic",
    keywords: ["food","foods","kitchen","chef","chefs","cook","cooks","cooking","recipe","recipes","eat","eats","eatery","dine","dining","restaurant","bistro","deli","meal","meals","taco","tacos","burger","burgers","sushi","noodle","noodles","ramen","bbq","grill","bakery","baker","bake"] },
  { key: "sweets", label: "Sweets", icon: IceCream, hue: 330, saturation: 65,
    fontClass: "font-serif italic font-semibold", fontLabel: "Sugar italic",
    keywords: ["sweet","sweets","candy","cake","cakes","dessert","desserts","chocolate","cocoa","gelato","icecream","donut","donuts","cookie","cookies"] },
  { key: "drinks", label: "Drinks", icon: Beer, hue: 40, saturation: 70,
    fontClass: "font-serif font-bold italic", fontLabel: "Tap italic",
    keywords: ["beer","brew","brewery","pub","ale","lager","cider","bar","bars","cocktail","cocktails","mixer"] },
  { key: "wine", label: "Wine", icon: Wine, hue: 340, saturation: 55,
    fontClass: "font-serif italic", fontLabel: "Vintner italic",
    keywords: ["wine","wines","vine","vineyard","cellar","chateau","vino","sommelier"] },
  { key: "fashion", label: "Fashion", icon: Shirt, hue: 300, saturation: 30,
    fontClass: "font-serif tracking-tight", fontLabel: "Atelier serif",
    keywords: ["fashion","style","styles","wear","wears","clothing","clothes","apparel","threads","thread","denim","tailor","couture","boutique","label","atelier"] },
  { key: "beauty", label: "Beauty", icon: Sparkles, hue: 320, saturation: 45,
    fontClass: "font-serif italic", fontLabel: "Salon italic",
    keywords: ["beauty","glow","skin","skincare","cosmetic","cosmetics","makeup","salon","spa","lash","lashes","brow","brows","hair","nails"] },
  { key: "jewelry", label: "Jewelry", icon: Gem, hue: 195, saturation: 60,
    fontClass: "font-serif italic tracking-tight", fontLabel: "Bijou italic",
    keywords: ["jewel","jewels","jewelry","jewellery","gem","gems","diamond","diamonds","gold","silver","platinum","ring","rings"] },
  { key: "luxury", label: "Luxury", icon: Crown, hue: 45, saturation: 75,
    fontClass: "font-serif italic tracking-tight", fontLabel: "Maison italic",
    keywords: ["lux","luxe","luxury","royal","royalty","elite","premium","prestige","noble","empire","imperial","majestic"] },
  { key: "pets", label: "Pets", icon: PawPrint, hue: 30, saturation: 50,
    fontClass: "font-sans font-black tracking-tight", fontLabel: "Paw black",
    keywords: ["pet","pets","dog","dogs","cat","cats","puppy","kitten","paw","paws","vet","kennel","groomer","grooming"] },
  { key: "kids", label: "Kids", icon: Baby, hue: 195, saturation: 55,
    fontClass: "font-sans font-black tracking-tight", fontLabel: "Play black",
    keywords: ["kid","kids","baby","babies","toddler","tot","tots","toy","toys","nursery","playroom","junior","little"] },
  { key: "family", label: "Family", icon: Heart, hue: 350, saturation: 45,
    fontClass: "font-serif italic", fontLabel: "Hearth italic",
    keywords: ["family","families","mom","mum","dad","parents","parenting","home","household"] },
  { key: "music", label: "Music", icon: Music, hue: 280, saturation: 55,
    fontClass: "font-serif italic", fontLabel: "Score italic",
    keywords: ["music","musical","sound","sounds","audio","song","songs","band","bands","record","records","vinyl","beat","beats","dj","mix","mixing","studio"] },
  { key: "gaming", label: "Gaming", icon: Gamepad2, hue: 265, saturation: 75,
    fontClass: "font-mono uppercase tracking-widest text-[0.9em]", fontLabel: "Arcade mono",
    keywords: ["game","games","gaming","gamer","play","player","arcade","quest","guild","raid","esport","esports","pixel"] },
  { key: "film", label: "Film", icon: Film, hue: 0, saturation: 0,
    fontClass: "font-serif font-black tracking-tight", fontLabel: "Marquee serif",
    keywords: ["film","films","movie","movies","cinema","picture","pictures","screen","reel","director","directed"] },
  { key: "media", label: "Media", icon: Radio, hue: 340, saturation: 50,
    fontClass: "font-sans font-light tracking-widest uppercase", fontLabel: "Broadcast caps",
    keywords: ["media","news","daily","weekly","monthly","press","post","posts","times","gazette","tribune","review","reviews","podcast","podcasts","radio","tv","channel","stream","streams"] },
  { key: "photo", label: "Photography", icon: Camera, hue: 0, saturation: 0,
    fontClass: "font-serif tracking-tight", fontLabel: "Lens serif",
    keywords: ["photo","photos","photography","photographer","shot","shots","frame","lens","exposure","darkroom","polaroid"] },
  { key: "art", label: "Art", icon: Palette, hue: 15, saturation: 65,
    fontClass: "font-serif italic", fontLabel: "Studio italic",
    keywords: ["art","arts","artist","gallery","paint","painter","canvas","studio","design","designer","draw","drawing","print","prints"] },
  { key: "health", label: "Health", icon: Stethoscope, hue: 180, saturation: 50,
    fontClass: "font-sans tracking-tight", fontLabel: "Clinic sans",
    keywords: ["health","clinic","med","medic","medical","medicine","doctor","doctors","dental","dentist","pharma","pharmacy","therapy","therapist","care","hospital"] },
  { key: "wellness", label: "Wellness", icon: Flower2, hue: 155, saturation: 45,
    fontClass: "font-serif italic", fontLabel: "Bloom italic",
    keywords: ["wellness","wellbeing","mind","mindful","calm","zen","meditation","meditate","holistic","balance","balanced","aura","chakra","bloom"] },
  { key: "nature", label: "Nature", icon: TreePine, hue: 140, saturation: 40,
    fontClass: "font-serif tracking-tight", fontLabel: "Grove serif",
    keywords: ["nature","natural","eco","organic","green","earth","leaf","leaves","tree","trees","forest","plant","plants","botanic","botanical","garden","farm","farms"] },
  { key: "education", label: "Education", icon: GraduationCap, hue: 220, saturation: 45,
    fontClass: "font-serif tracking-tight", fontLabel: "Academy serif",
    keywords: ["academy","school","schools","learn","learning","learners","teach","teacher","teachers","study","studies","student","students","tutor","tutors","course","courses","edu","university","college","scholar","scholars"] },
  { key: "spiritual", label: "Spiritual", icon: Church, hue: 45, saturation: 40,
    fontClass: "font-serif italic tracking-tight", fontLabel: "Chapel italic",
    keywords: ["faith","church","chapel","temple","spirit","spiritual","soul","souls","sacred","holy","divine","grace","pray","prayer"] },
  { key: "shopping", label: "Shopping", icon: ShoppingBag, hue: 320, saturation: 55,
    fontClass: "font-sans font-black tracking-tight", fontLabel: "Retail black",
    keywords: ["shop","shops","store","stores","mart","market","markets","buy","buys","deal","deals","bazaar","outlet","emporium"] },
];

// Function-word tokens we strip before scanning so "the" / "and" don't skew
// the split, plus common brand suffixes.
const STOPWORDS = new Set([
  "the","and","or","of","to","for","with","by","on","in","at","a","an",
  "co","inc","llc","ltd","company","site","web","online","hq",
]);

// Split a lowercase SLD into probable word tokens using a dictionary of
// tokens we care about (all category keywords + common connectors) — this
// lets "kicksweekly" → ["kicks","weekly"] and "stonecoldrock" → ["stone","cold","rock"].
const VOCAB = new Set<string>();
for (const c of CATEGORIES) for (const k of c.keywords) VOCAB.add(k);
for (const w of ["weekly","daily","monthly","world","global","hub","zone","spot","central","live","now","today","direct"]) VOCAB.add(w);

function segment(sld: string): string[] {
  const s = sld.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!s) return [];
  // Greedy longest-match segmentation against VOCAB; fall back to whole string.
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    let matched = "";
    for (let j = Math.min(s.length, i + 14); j > i + 1; j--) {
      const slice = s.slice(i, j);
      if (VOCAB.has(slice)) { matched = slice; break; }
    }
    if (matched) { out.push(matched); i += matched.length; }
    else i++;
  }
  return out;
}

// Simple heuristic: does the SLD look like a compound of two personal names?
// Used only when NO category matched — produces initials like "MS".
function looksLikePersonName(sld: string): boolean {
  // No vowel-less strings, at least 6 chars, mostly letters.
  if (sld.length < 6 || !/[aeiouy]/.test(sld)) return false;
  return /^[a-z]+$/.test(sld);
}

function initialsFromCompound(sld: string): string {
  // Try to split "marcellosingh" into two names by finding a vowel→consonant
  // boundary near the middle. Fallback: first two letters.
  const s = sld.toLowerCase();
  const mid = Math.floor(s.length / 2);
  for (let off = 0; off < mid - 1; off++) {
    for (const i of [mid + off, mid - off]) {
      if (i > 1 && i < s.length - 1) {
        const a = s[i - 1], b = s[i];
        // Split when a vowel is followed by a consonant near the middle.
        if (/[aeiouy]/.test(a) && /[^aeiouy]/.test(b)) {
          return (s[0] + s[i]).toUpperCase();
        }
      }
    }
  }
  return s.slice(0, 2).toUpperCase();
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export type DomainIdentity = {
  category: string;
  categoryLabel: string;
  Icon: LucideIcon | null;   // null → render monogram text instead
  monogram: string;          // used when Icon is null
  fontClass: string;
  fontLabel: string;
  hue: number;
  tint: string;
  tintStrong: string;
  border: string;
  ink: string;
};


export function identityForDomain(
  domain: string,
  override?: StyleOverride | null,
  categories?: CategoryDef[] | null,
): DomainIdentity {
  const base = identityForDomainBase(domain, categories);
  if (!override) return base;
  return applyOverride(base, override, domain);
}

// Convert admin/DB CategoryDef list into internal Cat[] with resolved
// icon + font references, filtered/sorted for matching.
function toInternalCats(defs: CategoryDef[]): Cat[] {
  return defs
    .filter((d) => d.enabled !== false)
    .slice()
    .sort((a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100))
    .map((d) => ({
      key: d.key,
      label: d.label,
      icon: ICON_LIBRARY[d.icon_key] ?? Sparkles,
      hue: d.hue,
      saturation: d.saturation,
      fontClass: FONT_LIBRARY[d.font_key]?.className ?? "font-sans font-black tracking-tighter",
      fontLabel: FONT_LIBRARY[d.font_key]?.label ?? "Grotesque black",
      keywords: d.keywords,
    }));
}


function applyOverride(base: DomainIdentity, o: StyleOverride, domain: string): DomainIdentity {
  const sld = (domain.split(".")[0] || domain).toLowerCase();
  const hue = typeof o.hue === "number" ? o.hue : base.hue;
  const sat = typeof o.saturation === "number" ? o.saturation : 55;
  const colorBase = `hsl(${hue} ${sat}% 55%)`;
  const font = o.font && FONT_LIBRARY[o.font];
  const iconKey = o.icon ?? undefined;
  const hasIconChoice = iconKey !== undefined;
  const Icon = hasIconChoice ? (iconKey && ICON_LIBRARY[iconKey]) || null : base.Icon;
  const monogram = (o.monogram && o.monogram.trim())
    ? o.monogram.trim().slice(0, 3).toUpperCase()
    : (base.monogram || (sld[0] || "?").toUpperCase());
  return {
    ...base,
    Icon,
    monogram,
    fontClass: font ? font.className : base.fontClass,
    fontLabel: font ? font.label : base.fontLabel,
    hue,
    tint:        `color-mix(in oklab, ${colorBase} 10%, transparent)`,
    tintStrong:  `color-mix(in oklab, ${colorBase} 22%, transparent)`,
    border:      `color-mix(in oklab, ${colorBase} 40%, transparent)`,
    ink:         `color-mix(in oklab, ${colorBase} 78%, currentColor)`,
  };
}

function identityForDomainBase(domain: string, categories?: CategoryDef[] | null): DomainIdentity {
  const sld = (domain.split(".")[0] || domain).toLowerCase();
  const tokens = segment(sld).filter((t) => !STOPWORDS.has(t));
  const cats: Cat[] = categories && categories.length ? toInternalCats(categories) : CATEGORIES;

  let best: { cat: Cat; score: number; longest: number } | null = null;
  for (const cat of cats) {
    let score = 0, longest = 0;
    for (const kw of cat.keywords) {
      if (tokens.includes(kw)) { score += 2; longest = Math.max(longest, kw.length); }
      else if (kw.length >= 5 && sld.includes(kw)) { score += 1; longest = Math.max(longest, kw.length); }
    }
    if (score > 0 && (!best || score > best.score || (score === best.score && longest > best.longest))) {
      best = { cat, score, longest };
    }
  }

  if (best) {
    const c = best.cat;
    const base = `hsl(${c.hue} ${c.saturation}% 55%)`;
    return {
      category: c.key,
      categoryLabel: c.label,
      Icon: c.icon,
      monogram: (sld[0] || "?").toUpperCase(),
      fontClass: c.fontClass,
      fontLabel: c.fontLabel,
      hue: c.hue,
      tint: `color-mix(in oklab, ${base} 10%, transparent)`,
      tintStrong: `color-mix(in oklab, ${base} 22%, transparent)`,
      border: `color-mix(in oklab, ${base} 40%, transparent)`,
      ink: `color-mix(in oklab, ${base} 78%, currentColor)`,
    };
  }

  const HUES = [22, 42, 82, 152, 188, 212, 262, 292, 332, 8];
  const FONTS = [
    { className: "font-serif italic", label: "Editorial italic" },
    { className: "font-serif font-bold", label: "Signature serif" },
    { className: "font-sans font-black tracking-tighter", label: "Monogram black" },
    { className: "font-serif tracking-tight", label: "Classic serif" },
  ];
  const h = hash(sld);
  const hue = HUES[h % HUES.length];
  const font = FONTS[Math.floor(h / 7) % FONTS.length];
  const monogram = looksLikePersonName(sld) ? initialsFromCompound(sld) : (sld[0] || "?").toUpperCase();
  const base = `hsl(${hue} 55% 55%)`;
  return {
    category: "initials",
    categoryLabel: "Initials",
    Icon: null,
    monogram,
    fontClass: font.className,
    fontLabel: font.label,
    hue,
    tint: `color-mix(in oklab, ${base} 10%, transparent)`,
    tintStrong: `color-mix(in oklab, ${base} 22%, transparent)`,
    border: `color-mix(in oklab, ${base} 40%, transparent)`,
    ink: `color-mix(in oklab, ${base} 78%, currentColor)`,
  };
}

// Snapshot of the built-in categories in the DB-shaped format used by the
// admin editor. Used to seed and to reset overrides.
export const DEFAULT_CATEGORY_DEFS: CategoryDef[] = CATEGORIES.map((c, i) => ({
  key: c.key,
  label: c.label,
  icon_key: iconKeyFor(c.icon),
  hue: c.hue,
  saturation: c.saturation,
  font_key: fontKeyFor(c.fontClass),
  keywords: c.keywords,
  sort_order: (i + 1) * 10,
  enabled: true,
}));
