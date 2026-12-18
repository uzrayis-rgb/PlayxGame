import type { GameModuleId, GameModuleStatus } from '../shared/types';
import mafiaCoverImg from '../assets/images/mafia_telegram_cover_1797499961454.jpg';
import hiddenWordCoverImg from '../assets/images/hidden_word_cover_1797501992488.jpg';
import unoCoverImg from '../assets/images/game_cover_uno_1797368693331.jpg';

export interface PlatformGameDefinition {
  id: GameModuleId;
  title: string;
  tagline: string;
  description: string;
  playersLabel: string;
  durationLabel: string;
  status: GameModuleStatus;
  coverImage: string;
  accentHex: string;
  supportsRanked: boolean;
  supportsPrivateRoom: boolean;
  supportsAiBot: boolean;
}

/**
 * Modular PLAYX GAME Registry.
 * New multiplayer modules (such as Mafia, Hidden Word, UNO, or Chess) plug into this registry
 * without modifying the core lobby, auth, or leaderboard systems.
 */
export const PLATFORM_GAMES: PlatformGameDefinition[] = [
  {
    id: 'checkers',
    title: 'Шашки',
    tagline: 'Тактика на доске 8×8',
    description:
      'Официальные правила с обязательным боем, сериями взятий, дальнобойными дамками, таймером и рейтингом ELO.',
    playersLabel: '1–2 игрока',
    durationLabel: '5–10 мин.',
    status: 'playable',
    coverImage: '/src/assets/images/game_cover_checkers_1797368692897.jpg',
    accentHex: '#8b5cf6',
    supportsRanked: true,
    supportsPrivateRoom: true,
    supportsAiBot: true,
  },
  {
    id: 'mafia',
    title: 'Мафия',
    tagline: 'Классика в группах Telegram',
    description:
      'Полноценная классическая Мафия с ботом-ведущим в групповых чатах: Дон, Мафия, Комиссар, Врач и Мирные жители на 6–20 игроков.',
    playersLabel: '6–20 игроков',
    durationLabel: '10–25 мин.',
    status: 'playable',
    coverImage: mafiaCoverImg,
    accentHex: '#7c3aed',
    supportsRanked: false,
    supportsPrivateRoom: true,
    supportsAiBot: false,
  },
  {
    id: 'hidden_word',
    title: 'Yashirin So‘z',
    tagline: 'Telegram guruhlarida o‘zbekcha so‘z topish o‘yini',
    description:
      'Tushuntiruvchi botdan maxfiy o‘zbekcha so‘z oladi va uni aytmasdan izohlaydi. Birinchi topgan +1 ochko va keyingi navbatni qo‘lga kiritadi!',
    playersLabel: '3–50 o‘yinchi',
    durationLabel: '5–15 daq.',
    status: 'playable',
    coverImage: hiddenWordCoverImg,
    accentHex: '#a855f7',
    supportsRanked: false,
    supportsPrivateRoom: true,
    supportsAiBot: false,
  },
  {
    id: 'uno',
    title: 'UNO',
    tagline: 'Классическая карточная игра · 2–4 игрока',
    description:
      'Играйте в UNO с друзьями, со случайными соперниками или против ботов на 2, 3 или 4 игрока со всеми специальными картами.',
    playersLabel: '2–4 игрока',
    durationLabel: '5–8 мин.',
    status: 'playable',
    coverImage: unoCoverImg,
    accentHex: '#6366f1',
    supportsRanked: true,
    supportsPrivateRoom: true,
    supportsAiBot: true,
  },
  {
    id: 'chess',
    title: 'Шахматы',
    tagline: 'Блиц и рапид партии',
    description:
      'Классическая стратегия на 64 клетках с добавлением времени, серверной проверкой ходов и сезонным рейтингом.',
    playersLabel: '1–2 игрока',
    durationLabel: '10–20 мин.',
    status: 'coming_soon',
    coverImage: '/src/assets/images/game_cover_chess_1797368693279.jpg',
    accentHex: '#a855f7',
    supportsRanked: true,
    supportsPrivateRoom: true,
    supportsAiBot: true,
  },
];
