import { useState } from 'react';
import {
  Bot,
  Globe,
  KeyRound,
  Play,
  Swords,
  Users,
  X,
} from 'lucide-react';
import type { FriendInfo } from '../../shared/types';
import type {
  UnoBotDifficulty,
  UnoMode,
  UnoPlayerCount,
} from '../../shared/unoEngine';
import { PlayerAvatar } from '../../components/PlayerAvatar';
import { triggerHaptic } from '../../services/telegram';
import { UnoCardIcon } from './UnoCardView';

interface UnoLobbyModalProps {
  open: boolean;
  wsConnected: boolean;
  friends: FriendInfo[];
  roomError: string | null;
  onClearError: () => void;
  onClose: () => void;
  onCreateFriendsRoom: (playerCount: UnoPlayerCount) => void;
  onJoinFriendsRoom: (roomCode: string) => void;
  onChallengeFriend: (targetPlayerId: string, playerCount: UnoPlayerCount) => void;
  onJoinMatchmaking: (playerCount: UnoPlayerCount) => void;
  onCreateBotGame: (
    playerCount: UnoPlayerCount,
    difficulty: UnoBotDifficulty,
  ) => void;
}

const MODE_OPTIONS: Array<{
  id: UnoMode;
  label: string;
  subtitle: string;
  Icon: typeof Users;
}> = [
  {
    id: 'friends',
    label: 'С друзьями',
    subtitle: 'Приватный стол и ссылка',
    Icon: KeyRound,
  },
  {
    id: 'random',
    label: 'Случайный',
    subtitle: 'Быстрый онлайн-подбор',
    Icon: Globe,
  },
  {
    id: 'bots',
    label: 'Против ботов',
    subtitle: 'Умные ИИ-соперники',
    Icon: Bot,
  },
];

const PLAYER_COUNT_OPTIONS: Array<{
  count: UnoPlayerCount;
  label: string;
}> = [
  { count: 2, label: '2 ИГРОКА' },
  { count: 3, label: '3 ИГРОКА' },
  { count: 4, label: '4 ИГРОКА' },
];

const DIFFICULTY_OPTIONS: Array<{
  id: UnoBotDifficulty;
  label: string;
  hint: string;
}> = [
  { id: 'easy', label: 'Лёгкий', hint: 'Расслабленная игра' },
  { id: 'medium', label: 'Средний', hint: 'Баланс тактики и удачи' },
  { id: 'hard', label: 'Сложный', hint: 'Счёт цветов и подлов UNO' },
];

const BOT_NAMES_BY_COUNT: Record<UnoPlayerCount, string[]> = {
  2: ['Smart Bot'],
  3: ['Smart Bot', 'Lucky Bot'],
  4: ['Smart Bot', 'Lucky Bot', 'Master Bot'],
};

export function UnoLobbyModal({
  open,
  wsConnected,
  friends,
  roomError,
  onClearError,
  onClose,
  onCreateFriendsRoom,
  onJoinFriendsRoom,
  onChallengeFriend,
  onJoinMatchmaking,
  onCreateBotGame,
}: UnoLobbyModalProps) {
  const [mode, setMode] = useState<UnoMode>('friends');
  const [playerCount, setPlayerCount] = useState<UnoPlayerCount>(4);
  const [botDifficulty, setBotDifficulty] =
    useState<UnoBotDifficulty>('medium');
  const [roomCodeInput, setRoomCodeInput] = useState('');

  if (!open) return null;

  const onlineFirstFriends = [...friends]
    .sort((a, b) => Number(b.online) - Number(a.online))
    .slice(0, 6);

  const compositionNote =
    mode === 'friends'
      ? `Вы + ${playerCount - 1} ${
          playerCount === 2 ? 'друг' : 'друга'
        } в закрытой комнате`
      : mode === 'random'
        ? `${playerCount} случайных игроков в очереди рейтинга UNO`
        : `Вы + ${playerCount - 1} ${
            playerCount === 2 ? 'бот' : 'бота'
          } (${BOT_NAMES_BY_COUNT[playerCount].join(', ')})`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="uno-lobby-modal-title"
    >
      <div
        className="animate-modal-enter flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3">
            <UnoCardIcon className="h-9 w-9" />
            <div>
              <h2
                id="uno-lobby-modal-title"
                className="font-display text-lg font-extrabold text-white"
              >
                UNO · PLAYX GAME
              </h2>
              <p className="text-xs text-slate-400">
                Выберите режим и точное количество игроков
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть меню UNO"
            className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* 1. Three Game Modes */}
          <div>
            <span className="mb-2 block text-xs font-bold text-slate-300">
              1. Режим игры
            </span>
            <div
              role="tablist"
              aria-label="Режим игры UNO"
              className="grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-[#0b0c12] p-1.5"
            >
              {MODE_OPTIONS.map(({ id, label, Icon }) => {
                const active = mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      triggerHaptic('selection');
                      onClearError();
                      setMode(id);
                    }}
                    className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-bold transition-all ${
                      active
                        ? 'bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-md shadow-violet-950/60'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="whitespace-nowrap">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Exact Player Count Selector (All 3 Modes) */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300">
                2. Количество игроков
              </span>
              <span className="text-[11px] font-medium text-violet-300">
                {compositionNote}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {PLAYER_COUNT_OPTIONS.map(({ count, label }) => {
                const selected = playerCount === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      onClearError();
                      setPlayerCount(count);
                    }}
                    className={`flex min-h-[60px] flex-col items-center justify-center gap-0.5 rounded-2xl border px-3 py-2.5 text-center transition-all active:scale-[0.97] ${
                      selected
                        ? 'border-violet-400 bg-violet-600/25 text-white shadow-lg shadow-violet-950/40 ring-1 ring-violet-400/60'
                        : 'border-white/10 bg-[#181a24] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <Users
                      className={`h-4 w-4 ${
                        selected ? 'text-violet-300' : 'text-slate-400'
                      }`}
                    />
                    <span className="font-display text-xs font-extrabold tracking-wide whitespace-nowrap sm:text-sm">
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Error Banner */}
          {roomError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/45 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200"
            >
              {roomError}
            </div>
          )}

          {/* 3. Mode-Specific Actions */}
          {mode === 'friends' && (
            <div className="space-y-4">
              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onClose();
                  onCreateFriendsRoom(playerCount);
                }}
                className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98] disabled:opacity-50"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Создать комнату UNO ({playerCount} игрока)</span>
              </button>

              {/* Join by code */}
              <div className="rounded-2xl border border-white/10 bg-[#171923] p-3.5">
                <p className="mb-2 text-xs font-semibold text-slate-300">
                  Уже есть код комнаты от друга?
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) => {
                      onClearError();
                      setRoomCodeInput(
                        e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '')
                          .slice(0, 6),
                      );
                    }}
                    placeholder="Код (напр. UN7K2A)"
                    aria-label="Код комнаты UNO"
                    className="font-mono-tabular min-h-[46px] min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0b0c11] px-3.5 text-sm font-bold tracking-wider text-white placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={roomCodeInput.trim().length < 4 || !wsConnected}
                    onClick={() => {
                      triggerHaptic('move');
                      const code = roomCodeInput.trim();
                      onClose();
                      onJoinFriendsRoom(code);
                    }}
                    className="min-h-[46px] shrink-0 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white transition-colors hover:bg-violet-500 disabled:opacity-45"
                  >
                    Войти
                  </button>
                </div>
              </div>

              {/* Invite from friends list */}
              {onlineFirstFriends.length > 0 && (
                <div className="rounded-2xl border border-white/10 bg-[#171923] p-3.5">
                  <p className="mb-2.5 text-xs font-semibold text-slate-300">
                    Пригласить друга прямо сейчас (стол на {playerCount} игрока)
                  </p>
                  <div className="space-y-2">
                    {onlineFirstFriends.map((f) => (
                      <div
                        key={f.playerId}
                        className="flex items-center justify-between gap-2.5 rounded-xl border border-white/8 bg-[#12131a] px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <PlayerAvatar
                            displayName={f.displayName}
                            avatarUrl={f.avatarUrl}
                            size="sm"
                            online={f.online}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-white">
                              {f.displayName}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {f.online ? 'В сети' : 'Офлайн'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!wsConnected}
                          onClick={() => {
                            triggerHaptic('move');
                            onClose();
                            onChallengeFriend(f.playerId, playerCount);
                          }}
                          className="flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-violet-600/25 px-3 text-xs font-bold text-violet-200 ring-1 ring-violet-500/40 transition-colors hover:bg-violet-600 hover:text-white disabled:opacity-45"
                        >
                          <Swords className="h-3.5 w-3.5" />
                          <span>Пригласить</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'random' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-white/10 bg-[#171923] p-4 text-xs leading-relaxed text-slate-300">
                Сервер подберёт ровно{' '}
                <strong className="text-white">{playerCount} живых игроков</strong>{' '}
                из очереди на {playerCount} места. Победа приносит очки UNO и повышает ваш рейтинг в таблице лидеров.
              </div>

              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onClose();
                  onJoinMatchmaking(playerCount);
                }}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-purple-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-purple-500 active:scale-[0.98] disabled:opacity-50"
              >
                <Globe className="h-4 w-4" />
                <span>Найти соперников ({playerCount} игрока)</span>
              </button>
            </div>
          )}

          {mode === 'bots' && (
            <div className="space-y-4">
              <div>
                <span className="mb-2 block text-xs font-bold text-slate-300">
                  3. Сложность ИИ-ботов
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {DIFFICULTY_OPTIONS.map((opt) => {
                    const selected = botDifficulty === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setBotDifficulty(opt.id);
                        }}
                        className={`flex min-h-[54px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-all ${
                          selected
                            ? 'border-violet-400 bg-violet-600/25 text-white'
                            : 'border-white/10 bg-[#171923] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <span className="text-xs font-bold">{opt.label}</span>
                        <span className="mt-0.5 text-[10px] leading-tight text-slate-400">
                          {opt.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#171923] px-3.5 py-2.5 text-xs text-slate-300">
                Соперники за столом:{' '}
                <span className="font-semibold text-white">
                  {BOT_NAMES_BY_COUNT[playerCount].join(' · ')}
                </span>
              </div>

              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onClose();
                  onCreateBotGame(playerCount, botDifficulty);
                }}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-sm font-extrabold text-white shadow-lg shadow-violet-950/60 transition-all hover:from-violet-500 hover:to-indigo-500 active:scale-[0.98] disabled:opacity-50"
              >
                <Bot className="h-4 w-4" />
                <span>Начать игру ({playerCount} игрока)</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
