import { useState } from 'react';
import {
  Bot,
  Clock,
  Gamepad2,
  Globe,
  KeyRound,
  Play,
  Users,
  X,
} from 'lucide-react';
import {
  PLATFORM_GAMES,
  type PlatformGameDefinition,
} from '../platform/gameRegistry';
import type { CheckersDifficulty } from '../shared/types';
import { GameCover } from './HomeScreen';
import { MafiaGuideModal } from './MafiaGuideModal';
import { HiddenWordGuideModal } from './HiddenWordGuideModal';
import { UnoCardIcon } from '../games/uno/UnoCardView';
import { triggerHaptic } from '../services/telegram';

interface GamesViewProps {
  sessionToken: string | null;
  onlinePlayers: number;
  wsConnected: boolean;
  onJoinMatchmaking: () => void;
  onCreatePrivateRoom: () => void;
  onStartLocalOrBot: (mode: 'bot' | 'local', difficulty: CheckersDifficulty) => void;
  onOpenUnoLobby: () => void;
}

export function GamesView({
  sessionToken,
  onlinePlayers,
  wsConnected,
  onJoinMatchmaking,
  onCreatePrivateRoom,
  onStartLocalOrBot,
  onOpenUnoLobby,
}: GamesViewProps) {
  const [comingSoonGame, setComingSoonGame] =
    useState<PlatformGameDefinition | null>(null);
  const [mafiaModalOpen, setMafiaModalOpen] = useState(false);
  const [hiddenWordModalOpen, setHiddenWordModalOpen] = useState(false);
  const checkersGame = PLATFORM_GAMES.find((g) => g.id === 'checkers')!;
  const unoGame = PLATFORM_GAMES.find((g) => g.id === 'uno')!;
  const mafiaGame = PLATFORM_GAMES.find((g) => g.id === 'mafia')!;
  const hiddenWordGame = PLATFORM_GAMES.find((g) => g.id === 'hidden_word')!;
  const upcomingGames = PLATFORM_GAMES.filter((g) => g.status === 'coming_soon');

  return (
    <main
      className="mx-auto w-full max-w-6xl space-y-6 px-4 pt-5 sm:px-6"
      style={{ paddingBottom: 'calc(5.75rem + var(--safe-bottom))' }}
    >
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-white">
            Каталог игр
          </h1>
          <p className="text-xs text-slate-400">
            Выберите дисциплину и начните партию на платформе PLAYX GAME
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#12131a] px-3 py-2 text-xs text-slate-300">
          <Gamepad2 className="h-4 w-4 text-violet-400" />
          <span className="font-mono-tabular font-semibold">{onlinePlayers} в игре</span>
        </div>
      </div>

      {/* Featured Active Game: Checkers */}
      <section className="overflow-hidden rounded-3xl border border-violet-500/35 bg-[#12131a] shadow-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="relative aspect-[16/9] overflow-hidden lg:col-span-5 lg:aspect-auto lg:min-h-[260px]">
            <GameCover game={checkersGame} />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/30 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#12131a]" />
            <div className="absolute top-3.5 left-3.5 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-300 ring-1 ring-emerald-400/40 backdrop-blur-md">
              Доступна сейчас
            </div>
          </div>

          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
            <div>
              <h2 className="font-display text-2xl font-extrabold text-white">
                {checkersGame.title}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-300">
                {checkersGame.description}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                {checkersGame.playersLabel} · {checkersGame.durationLabel} · Рейтинг ELO и быстрые дуэли
              </p>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onJoinMatchmaking();
                }}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl bg-violet-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-violet-500 disabled:opacity-50"
              >
                <Globe className="h-4 w-4" />
                <span>Онлайн ELO</span>
              </button>

              <button
                type="button"
                disabled={!wsConnected}
                onClick={() => {
                  triggerHaptic('move');
                  onCreatePrivateRoom();
                }}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#1a1c27] px-3 py-2 text-xs font-semibold text-white transition-colors hover:border-violet-500/40 disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4 text-violet-300" />
                <span>Комната</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  onStartLocalOrBot('bot', 'medium');
                }}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#1a1c27] px-3 py-2 text-xs font-semibold text-white transition-colors hover:border-violet-500/40"
              >
                <Bot className="h-4 w-4 text-emerald-300" />
                <span>Против бота</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  onStartLocalOrBot('local', 'medium');
                }}
                className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#1a1c27] px-3 py-2 text-xs font-semibold text-white transition-colors hover:border-violet-500/40"
              >
                <Users className="h-4 w-4 text-amber-300" />
                <span>На 1 экране</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Active Game: UNO */}
      <section className="overflow-hidden rounded-3xl border border-indigo-400/40 bg-gradient-to-br from-[#161529] via-[#12131a] to-[#12131a] shadow-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="relative aspect-[16/9] overflow-hidden lg:col-span-5 lg:aspect-auto lg:min-h-[250px]">
            <GameCover game={unoGame} />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/30 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#12131a]" />
            <div className="absolute top-3.5 left-3.5 flex items-center gap-2">
              <UnoCardIcon className="h-9 w-9 drop-shadow-lg" />
              <div className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-300 ring-1 ring-emerald-400/40 backdrop-blur-md">
                Доступна сейчас · 2–4 игрока
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
            <div>
              <h2 className="font-display text-2xl font-extrabold text-white">
                {unoGame.title} · {unoGame.tagline}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-300">
                {unoGame.description}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Друзья, случайный подбор и боты · Все специальные карты и очки UNO
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  onOpenUnoLobby();
                }}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-xs font-extrabold whitespace-nowrap text-white shadow-lg shadow-violet-950/60 transition-colors hover:from-violet-500 hover:to-indigo-500"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Играть в UNO (2 / 3 / 4 игрока)</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Active Game: Classic Mafia (Telegram Groups) */}
      <section className="overflow-hidden rounded-3xl border border-violet-500/35 bg-[#110f1b] shadow-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="relative aspect-[16/9] overflow-hidden lg:col-span-5 lg:aspect-auto lg:min-h-[240px]">
            <GameCover game={mafiaGame} />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#110f1b] via-black/30 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#110f1b]" />
            <div className="absolute top-3.5 left-3.5 rounded-lg bg-violet-600/30 px-2.5 py-1 text-xs font-bold text-violet-200 ring-1 ring-violet-400/45 backdrop-blur-md">
              Доступна в группах Telegram
            </div>
          </div>

          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
            <div>
              <h2 className="font-display text-2xl font-extrabold text-white">
                {mafiaGame.title} · {mafiaGame.tagline}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-300">
                {mafiaGame.description}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                {mafiaGame.playersLabel} · {mafiaGame.durationLabel} · Русский и O‘zbekcha · /mafia в группе
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  setMafiaModalOpen(true);
                }}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-xs font-extrabold whitespace-nowrap text-white shadow-lg shadow-violet-950/60 transition-colors hover:from-violet-500 hover:to-indigo-500"
              >
                <Play className="h-4 w-4" />
                <span>Открыть и играть в Мафию</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Active Game: Yashirin So‘z (Hidden Word - Telegram Groups, Uzbek) */}
      <section className="overflow-hidden rounded-3xl border border-violet-500/35 bg-[#110f1b] shadow-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="relative aspect-[16/9] overflow-hidden lg:col-span-5 lg:aspect-auto lg:min-h-[240px]">
            <GameCover game={hiddenWordGame} />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#110f1b] via-black/30 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-[#110f1b]" />
            <div className="absolute top-3.5 left-3.5 rounded-lg bg-violet-600/30 px-2.5 py-1 text-xs font-bold text-violet-200 ring-1 ring-violet-400/45 backdrop-blur-md">
              Telegram guruhlarida · O‘zbek tilida
            </div>
          </div>

          <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
            <div>
              <h2 className="font-display text-2xl font-extrabold text-white">
                {hiddenWordGame.title} · {hiddenWordGame.tagline}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-300">
                {hiddenWordGame.description}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                {hiddenWordGame.playersLabel} · {hiddenWordGame.durationLabel} · O‘zbek tili · /soz guruhda
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('move');
                  setHiddenWordModalOpen(true);
                }}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-xs font-extrabold whitespace-nowrap text-white shadow-lg shadow-violet-950/60 transition-colors hover:from-violet-500 hover:to-indigo-500"
              >
                <Play className="h-4 w-4" />
                <span>Yashirin So‘z o‘yinini ochish</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Upcoming Modules */}
      <section>
        <h2 className="mb-3 font-display text-lg font-bold text-white">
          Скоро в PLAYX GAME
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {upcomingGames.map((game) => (
            <button
              key={game.id}
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setComingSoonGame(game);
              }}
              className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#12131a] text-left transition-colors hover:border-white/25 active:scale-[0.99]"
            >
              <div className="relative aspect-[16/9] w-full overflow-hidden">
                <GameCover game={game} />
                <div className="absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/35 to-transparent" />
                <div className="absolute top-3 right-3 flex items-center gap-1 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-semibold text-slate-200 backdrop-blur-md">
                  <Clock className="h-3.5 w-3.5 text-violet-300" />
                  <span>В разработке</span>
                </div>
                <div className="absolute bottom-3 left-4 right-4">
                  <p className="text-xs font-semibold text-violet-300">
                    {game.tagline}
                  </p>
                  <h3 className="font-display text-xl font-bold text-white">
                    {game.title}
                  </h3>
                </div>
              </div>
              <div className="p-4">
                <p className="text-xs leading-relaxed text-slate-400">
                  {game.description}
                </p>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {game.playersLabel} · {game.durationLabel}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-violet-300">
                    <Play className="h-3 w-3" />
                    Подробнее
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {comingSoonGame && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setComingSoonGame(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-modal-enter w-full max-w-md overflow-hidden rounded-t-3xl border border-white/15 bg-[#12131a] shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[16/9] w-full overflow-hidden">
              <GameCover game={comingSoonGame} />
              <div className="absolute inset-0 bg-gradient-to-t from-[#12131a] via-black/30 to-transparent" />
              <button
                type="button"
                onClick={() => setComingSoonGame(null)}
                aria-label="Закрыть окно"
                className="absolute top-3 right-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-5 right-5">
                <span className="text-xs font-semibold text-violet-300">
                  Модульный релиз · {comingSoonGame.playersLabel}
                </span>
                <h3 className="font-display text-2xl font-bold text-white">
                  {comingSoonGame.title}
                </h3>
              </div>
            </div>
            <div className="p-5">
              <p className="text-sm leading-relaxed text-slate-300">
                {comingSoonGame.description}
              </p>
              <p className="mt-3 text-xs leading-relaxed text-slate-400">
                Игра полностью интегрируется с вашим профилем PLAYX GAME, друзьями и общей таблицей лидеров.
              </p>
              <button
                type="button"
                onClick={() => setComingSoonGame(null)}
                className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-500"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
      <MafiaGuideModal
        open={mafiaModalOpen}
        sessionToken={sessionToken}
        onClose={() => setMafiaModalOpen(false)}
      />
      <HiddenWordGuideModal
        open={hiddenWordModalOpen}
        sessionToken={sessionToken}
        onClose={() => setHiddenWordModalOpen(false)}
      />
    </main>
  );
}
