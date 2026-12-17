import crypto from 'node:crypto';

export type SozCategoryId =
  | 'animals'
  | 'fruits'
  | 'food'
  | 'vehicles'
  | 'professions'
  | 'household'
  | 'nature'
  | 'places'
  | 'sports'
  | 'everyday';

export interface SozWordEntry {
  word: string;
  categoryId: SozCategoryId;
  categoryLabel: string;
}

const CATEGORY_WORDS: Array<{
  categoryId: SozCategoryId;
  categoryLabel: string;
  words: string[];
}> = [
  {
    categoryId: 'animals',
    categoryLabel: '🐾 Hayvonlar',
    words: [
      'Sher',
      'Yo‘lbars',
      'Fil',
      'Jirafa',
      'Ayiq',
      'Bo‘ri',
      'Tulki',
      'Quyon',
      'Kiyik',
      'Ot',
      'Sigir',
      'Qo‘y',
      'Echki',
      'Tuya',
      'It',
      'Mushuk',
      'Tovuq',
      'O‘rdak',
      'Burgut',
      'Kapalak',
      'Ari',
      'Baliq',
      'Delfin',
      'Kit',
      'Toshbaqa',
      'Ilon',
      'Timsoh',
      'Maymun',
      'Kenguru',
      'Pingvin',
      'Boyo‘g‘li',
      'Qaldirg‘och',
      'Kabutar',
      'Tipratikan',
      'Olmaxon',
    ],
  },
  {
    categoryId: 'fruits',
    categoryLabel: '🍎 Mevalar',
    words: [
      'Olma',
      'Nok',
      'Uzum',
      'Shaftoli',
      'O‘rik',
      'Gilos',
      'Olcha',
      'Anor',
      'Anjir',
      'Xurmo',
      'Behi',
      'Banan',
      'Apelsin',
      'Mandarin',
      'Limon',
      'Kivi',
      'Ananas',
      'Mango',
      'Qulupnay',
      'Malina',
      'Tarvuz',
      'Qovun',
      'Kokos',
      'Avokado',
      'Yong‘oq',
      'Bodom',
      'Pista',
      'Olxo‘ri',
    ],
  },
  {
    categoryId: 'food',
    categoryLabel: '🍽 Taomlar',
    words: [
      'Osh',
      'Somsa',
      'Manti',
      'Shashlik',
      'Lag‘mon',
      'Mastava',
      'Sho‘rva',
      'Chuchvara',
      'Norin',
      'Qazi',
      'Dimlama',
      'Beshbarmoq',
      'Non',
      'Patir',
      'Pitsa',
      'Burger',
      'Lavash',
      'Tuxum',
      'Pishloq',
      'Sariyog‘',
      'Qatiq',
      'Asal',
      'Murabbo',
      'Muzqaymoq',
      'Tort',
      'Shokolad',
      'Blinchik',
      'Salat',
      'Bo‘tqa',
      'Choy',
      'Qahva',
      'Kebab',
    ],
  },
  {
    categoryId: 'vehicles',
    categoryLabel: '🚗 Transport',
    words: [
      'Mashina',
      'Avtobus',
      'Trolleybus',
      'Tramvay',
      'Metro',
      'Poyezd',
      'Samolyot',
      'Vertolyot',
      'Kema',
      'Qayiq',
      'Velosiped',
      'Mototsikl',
      'Skuter',
      'Traktor',
      'Taksi',
      'Tez yordam',
      'Yuk mashinasi',
      'Ekskavator',
      'Kran',
      'Raketa',
      'Yaxta',
      'Samokat',
      'Elektromobil',
      'Furgon',
    ],
  },
  {
    categoryId: 'professions',
    categoryLabel: '👨‍⚕️ Kasblar',
    words: [
      'Shifokor',
      'O‘qituvchi',
      'Muhandis',
      'Dasturchi',
      'Oshpaz',
      'Haydovchi',
      'Uchuvchi',
      'Quruvchi',
      'Advokat',
      'Sudya',
      'Politsiyachi',
      'O‘t o‘chiruvchi',
      'Sartarosh',
      'Tikuvchi',
      'Rassom',
      'Shoir',
      'Jurnalist',
      'Fotograf',
      'Dizayner',
      'Musiqachi',
      'Aktyor',
      'Sportchi',
      'Dehqon',
      'Bog‘bon',
      'Hamshira',
      'Stomatolog',
      'Buxgalter',
      'Sotuvchi',
      'Kassir',
      'Kosmonavt',
    ],
  },
  {
    categoryId: 'household',
    categoryLabel: '🛋 Uy buyumlari',
    words: [
      'Divan',
      'Kreslo',
      'Stol',
      'Stul',
      'Karavot',
      'Shkaf',
      'Gilam',
      'Parda',
      'Ko‘rpa',
      'Yostiq',
      'Oyna',
      'Chiroq',
      'Qandil',
      'Muzlatgich',
      'Kir yuvish mashinasi',
      'Changyutgich',
      'Dazmol',
      'Televizor',
      'Konditsioner',
      'Soat',
      'Qozon',
      'Tova',
      'Choynak',
      'Piyola',
      'Kosa',
      'Qoshiq',
      'Vilka',
      'Pichoq',
      'Sovun',
      'Sochiq',
      'Lagancha',
      'Javon',
    ],
  },
  {
    categoryId: 'nature',
    categoryLabel: '🌿 Tabiat',
    words: [
      'Quyosh',
      'Oy',
      'Yulduz',
      'Bulut',
      'Yomg‘ir',
      'Qor',
      'Shamol',
      'Momaqaldiroq',
      'Kamalak',
      'Tog‘',
      'Daryo',
      'Ko‘l',
      'Dengiz',
      'Okean',
      'O‘rmon',
      'Cho‘l',
      'Vodiy',
      'Sharshara',
      'Vulqon',
      'Orol',
      'Daraxt',
      'Gul',
      'Maysa',
      'Tosh',
      'Qum',
      'Tuproq',
      'Bahor',
      'Yoz',
      'Kuz',
      'Qish',
    ],
  },
  {
    categoryId: 'places',
    categoryLabel: '🏛 Joylar',
    words: [
      'Maktab',
      'Universitet',
      'Kasalxona',
      'Bozor',
      'Do‘kon',
      'Restoran',
      'Kafe',
      'Kutubxona',
      'Muzey',
      'Teatr',
      'Kinoteatr',
      'Stadion',
      'Bog‘',
      'Plyaj',
      'Aeroport',
      'Vokzal',
      'Mehmonxona',
      'Bank',
      'Dorixona',
      'Masjid',
      'Sartaroshxona',
      'Zavod',
      'Ofis',
      'Qishloq',
      'Shahar',
      'Ko‘prik',
      'Maydon',
      'Bekat',
    ],
  },
  {
    categoryId: 'sports',
    categoryLabel: '⚽ Sport',
    words: [
      'Futbol',
      'Basketbol',
      'Voleybol',
      'Tennis',
      'Shaxmat',
      'Shashka',
      'Kurash',
      'Boks',
      'Suzish',
      'Yugurish',
      'Velosport',
      'Gimnastika',
      'Karate',
      'Dzyudo',
      'Taekvondo',
      'Golf',
      'Xokkey',
      'Chang‘i',
      'Konki',
      'Kamondan otish',
      'Stol tennisi',
      'Badminton',
      'Alpinizm',
      'Qilichbozlik',
    ],
  },
  {
    categoryId: 'everyday',
    categoryLabel: '🎒 Kundalik buyumlar',
    words: [
      'Telefon',
      'Noutbuk',
      'Quloqchin',
      'Kalit',
      'Hamyon',
      'Sumka',
      'Ryukzak',
      'Ko‘zoynak',
      'Soyabon',
      'Ruchka',
      'Qalam',
      'Daftar',
      'Kitob',
      'Taroq',
      'Cho‘tka',
      'Zaryadka',
      'Fleshka',
      'Kamera',
      'Pasport',
      'Tanga',
      'Qog‘oz',
      'Qaychi',
      'Yelim',
      'Termos',
      'Shisha idish',
      'Fonar',
      'Kompas',
      'Karta',
      'Sovg‘a',
      'Niqob',
    ],
  },
];

export const SOZ_WORD_BANK: SozWordEntry[] = CATEGORY_WORDS.flatMap((cat) =>
  cat.words.map((word) => ({
    word,
    categoryId: cat.categoryId,
    categoryLabel: cat.categoryLabel,
  })),
);

/**
 * Normalizes Uzbek text across all apostrophe variants (`‘`, `’`, `'`, `` ` ``, `ʼ`, `ʻ`),
 * hyphens, punctuation, and case so guesses match fairly regardless of keyboard layout.
 */
export function normalizeUzbekText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02BC\u02BB\u0060\u00B4']/g, "'")
    .replace(/[-–—]/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const UZBEK_COMMON_SUFFIX_RE =
  /^(?:lar|larni|larning|larga|larda|lardan|lari|ni|ning|ga|ka|qa|da|ta|dan|tan|im|ing|i|si|cha|li|lik|siz|dir)?$/;

/**
 * Checks whether a group player's chat message accurately guesses the secret word.
 */
export function doesMessageGuessSecretWord(
  messageText: string,
  secretWord: string,
): boolean {
  const normMsg = normalizeUzbekText(messageText);
  const normWord = normalizeUzbekText(secretWord);
  if (!normMsg || !normWord) return false;

  if (normMsg === normWord) return true;

  // Exact word or multi-word phrase bounded by token boundaries
  const msgTokens = normMsg.split(' ');
  const wordTokens = normWord.split(' ');

  if (wordTokens.length === 1) {
    if (msgTokens.includes(normWord)) return true;
    // Accept simple apostrophe omission only if user typed e.g. "orik" for "o'rik"
    const deAposMsgTokens = msgTokens.map((t) => t.replace(/'/g, ''));
    const deAposWord = normWord.replace(/'/g, '');
    if (deAposWord.length >= 3 && deAposMsgTokens.includes(deAposWord)) {
      return true;
    }
    return false;
  }

  for (let i = 0; i <= msgTokens.length - wordTokens.length; i++) {
    let allMatch = true;
    for (let j = 0; j < wordTokens.length; j++) {
      if (
        msgTokens[i + j].replace(/'/g, '') !== wordTokens[j].replace(/'/g, '')
      ) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }

  return false;
}

/**
 * Detects whether the active describer leaked the secret word (exact, suffixed, or spaced-out).
 */
export function doesDescriberCheatWithSecretWord(
  messageText: string,
  secretWord: string,
): boolean {
  if (doesMessageGuessSecretWord(messageText, secretWord)) {
    return true;
  }

  const normMsg = normalizeUzbekText(messageText);
  const normWord = normalizeUzbekText(secretWord);
  if (!normMsg || !normWord) return false;

  const msgTokens = normMsg.split(' ');
  const deAposWord = normWord.replace(/'/g, '');

  // Catch inflected forms of single-word secret (e.g., "olmani", "mashinalar")
  if (!normWord.includes(' ')) {
    for (const tok of msgTokens) {
      const cleanTok = tok.replace(/'/g, '');
      if (cleanTok === deAposWord) return true;
      if (cleanTok.startsWith(deAposWord)) {
        const tail = cleanTok.slice(deAposWord.length);
        if (UZBEK_COMMON_SUFFIX_RE.test(tail)) {
          return true;
        }
        if (deAposWord.length >= 5) {
          return true;
        }
      }
    }
  }

  // Catch spaced-out obfuscation like "o l m a" or "s h e r"
  const singleCharCount = msgTokens.filter((t) => t.length === 1).length;
  if (deAposWord.length >= 3 && singleCharCount >= 3) {
    const collapsed = msgTokens.join('').replace(/'/g, '');
    if (collapsed.includes(deAposWord)) {
      return true;
    }
  }

  return false;
}

/**
 * Picks a fresh Uzbek secret word using CSPRNG while avoiding any word already used in this game.
 */
export function pickNextSozWord(usedWords: string[]): SozWordEntry {
  const usedSet = new Set(usedWords.map((w) => normalizeUzbekText(w)));
  let pool = SOZ_WORD_BANK.filter(
    (entry) => !usedSet.has(normalizeUzbekText(entry.word)),
  );
  if (pool.length === 0) {
    pool = SOZ_WORD_BANK;
  }
  const index = crypto.randomInt(0, pool.length);
  return pool[index];
}
