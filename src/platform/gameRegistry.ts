import type { GameModuleId, GameModuleStatus } from '../shared/types';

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
 * New multiplayer modules (such as UNO or Chess) plug into this registry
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
    id: 'uno',
    title: 'UNO',
    tagline: 'Многопользовательская карточная арена',
    description:
      'Динамичные партии на 2–4 игрока с активными картами, сменой цвета и рейтинговыми столами.',
    playersLabel: '2–4 игрока',
    durationLabel: '5–8 мин.',
    status: 'coming_soon',
    coverImage: '/src/assets/images/game_cover_uno_1797368693331.jpg',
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
