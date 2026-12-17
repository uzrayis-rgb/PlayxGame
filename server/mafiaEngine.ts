import crypto from 'node:crypto';
import type { MafiaRole } from '../src/shared/types.ts';

export const MAFIA_MIN_PLAYERS = 6;
export const MAFIA_MAX_PLAYERS = 20;

export interface MafiaEnginePlayer {
  telegramId: number;
  displayName: string;
  username: string;
  seatNumber: number;
  role: MafiaRole;
  alive: boolean;
}

export interface MafiaNightVoteInput {
  actorTelegramId: number;
  targetTelegramId: number;
  createdAtMs: number;
}

export interface MafiaNightResolution {
  chosenMafiaTargetId: number | null;
  doctorProtectedTargetId: number | null;
  savedByDoctor: boolean;
  eliminatedTelegramId: number | null;
}

export interface MafiaDayVoteInput {
  voterTelegramId: number;
  targetTelegramId: number;
}

export interface MafiaDayVoteTally {
  totalVotes: number;
  countsByTarget: Map<number, number>;
  maxVotes: number;
  topCandidates: number[];
}

export function isMafiaTeamRole(role: MafiaRole | null | undefined): boolean {
  return role === 'don' || role === 'mafia';
}

export function getRoleDistributionCounts(playerCount: number): {
  don: number;
  mafia: number;
  commissioner: number;
  doctor: number;
  civilian: number;
} {
  if (
    !Number.isInteger(playerCount) ||
    playerCount < MAFIA_MIN_PLAYERS ||
    playerCount > MAFIA_MAX_PLAYERS
  ) {
    throw new Error(
      `Количество игроков должно быть от ${MAFIA_MIN_PLAYERS} до ${MAFIA_MAX_PLAYERS}`,
    );
  }

  let totalMafiaTeam = 2;
  if (playerCount >= 18) {
    totalMafiaTeam = 6;
  } else if (playerCount >= 15) {
    totalMafiaTeam = 5;
  } else if (playerCount >= 11) {
    totalMafiaTeam = 4;
  } else if (playerCount >= 8) {
    totalMafiaTeam = 3;
  } else {
    totalMafiaTeam = 2;
  }

  const don = 1;
  const mafia = totalMafiaTeam - 1;
  const commissioner = 1;
  const doctor = 1;
  const civilian = playerCount - (don + mafia + commissioner + doctor);

  return { don, mafia, commissioner, doctor, civilian };
}

export function assignClassicMafiaRoles(playerCount: number): MafiaRole[] {
  const counts = getRoleDistributionCounts(playerCount);
  const deck: MafiaRole[] = [
    ...Array<MafiaRole>(counts.don).fill('don'),
    ...Array<MafiaRole>(counts.mafia).fill('mafia'),
    ...Array<MafiaRole>(counts.commissioner).fill('commissioner'),
    ...Array<MafiaRole>(counts.doctor).fill('doctor'),
    ...Array<MafiaRole>(counts.civilian).fill('civilian'),
  ];

  // Cryptographically uniform Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }

  return deck;
}

export function resolveMafiaCollectiveTarget(params: {
  players: MafiaEnginePlayer[];
  mafiaVotes: MafiaNightVoteInput[];
}): number | null {
  const livingById = new Map(
    params.players.filter((p) => p.alive).map((p) => [p.telegramId, p]),
  );

  const livingDonId =
    params.players.find((p) => p.alive && p.role === 'don')?.telegramId ?? null;

  const validVotes = params.mafiaVotes.filter((v) => {
    const actor = livingById.get(v.actorTelegramId);
    const target = livingById.get(v.targetTelegramId);
    return (
      Boolean(actor && isMafiaTeamRole(actor.role)) &&
      Boolean(target && !isMafiaTeamRole(target.role))
    );
  });

  if (validVotes.length === 0) return null;

  const tally = new Map<number, { count: number; earliestMs: number; hasDon: boolean }>();
  for (const v of validVotes) {
    const prev = tally.get(v.targetTelegramId);
    const isDonVote = livingDonId !== null && v.actorTelegramId === livingDonId;
    if (!prev) {
      tally.set(v.targetTelegramId, {
        count: 1,
        earliestMs: v.createdAtMs,
        hasDon: isDonVote,
      });
    } else {
      prev.count += 1;
      prev.earliestMs = Math.min(prev.earliestMs, v.createdAtMs);
      if (isDonVote) prev.hasDon = true;
    }
  }

  let bestTargetId: number | null = null;
  let bestScore: { count: number; hasDon: boolean; earliestMs: number } | null = null;

  for (const [targetId, info] of tally.entries()) {
    if (!bestScore) {
      bestTargetId = targetId;
      bestScore = info;
      continue;
    }
    if (info.count > bestScore.count) {
      bestTargetId = targetId;
      bestScore = info;
    } else if (info.count === bestScore.count) {
      if (info.hasDon && !bestScore.hasDon) {
        bestTargetId = targetId;
        bestScore = info;
      } else if (info.hasDon === bestScore.hasDon && info.earliestMs < bestScore.earliestMs) {
        bestTargetId = targetId;
        bestScore = info;
      }
    }
  }

  return bestTargetId;
}

export function resolveNightPhase(params: {
  players: MafiaEnginePlayer[];
  mafiaVotes: MafiaNightVoteInput[];
  doctorTargetId: number | null;
}): MafiaNightResolution {
  const livingIds = new Set(
    params.players.filter((p) => p.alive).map((p) => p.telegramId),
  );

  const chosenMafiaTargetId = resolveMafiaCollectiveTarget({
    players: params.players,
    mafiaVotes: params.mafiaVotes,
  });

  const validDoctorTarget =
    params.doctorTargetId !== null && livingIds.has(params.doctorTargetId)
      ? params.doctorTargetId
      : null;

  if (chosenMafiaTargetId === null) {
    return {
      chosenMafiaTargetId: null,
      doctorProtectedTargetId: validDoctorTarget,
      savedByDoctor: false,
      eliminatedTelegramId: null,
    };
  }

  if (validDoctorTarget !== null && validDoctorTarget === chosenMafiaTargetId) {
    return {
      chosenMafiaTargetId,
      doctorProtectedTargetId: validDoctorTarget,
      savedByDoctor: true,
      eliminatedTelegramId: null,
    };
  }

  return {
    chosenMafiaTargetId,
    doctorProtectedTargetId: validDoctorTarget,
    savedByDoctor: false,
    eliminatedTelegramId: chosenMafiaTargetId,
  };
}

export function tallyDayVotes(params: {
  livingPlayers: MafiaEnginePlayer[];
  votes: MafiaDayVoteInput[];
  allowedCandidateIds?: number[] | null;
}): MafiaDayVoteTally {
  const livingSet = new Set(
    params.livingPlayers.filter((p) => p.alive).map((p) => p.telegramId),
  );
  const candidateSet =
    params.allowedCandidateIds && params.allowedCandidateIds.length > 0
      ? new Set(
          params.allowedCandidateIds.filter((id) => livingSet.has(id)),
        )
      : livingSet;

  const countsByTarget = new Map<number, number>();
  for (const candId of candidateSet) {
    countsByTarget.set(candId, 0);
  }

  const seenVoters = new Set<number>();
  let totalVotes = 0;

  for (const vote of params.votes) {
    if (!livingSet.has(vote.voterTelegramId)) continue;
    if (!candidateSet.has(vote.targetTelegramId)) continue;
    if (seenVoters.has(vote.voterTelegramId)) continue;
    seenVoters.add(vote.voterTelegramId);
    countsByTarget.set(
      vote.targetTelegramId,
      (countsByTarget.get(vote.targetTelegramId) ?? 0) + 1,
    );
    totalVotes += 1;
  }

  let maxVotes = 0;
  for (const count of countsByTarget.values()) {
    if (count > maxVotes) maxVotes = count;
  }

  const topCandidates: number[] = [];
  if (maxVotes > 0) {
    for (const [targetId, count] of countsByTarget.entries()) {
      if (count === maxVotes) topCandidates.push(targetId);
    }
  }

  return {
    totalVotes,
    countsByTarget,
    maxVotes,
    topCandidates,
  };
}

export function checkMafiaWinCondition(
  players: MafiaEnginePlayer[],
): 'civilians' | 'mafia' | null {
  let livingMafia = 0;
  let livingNonMafia = 0;

  for (const player of players) {
    if (!player.alive) continue;
    if (isMafiaTeamRole(player.role)) {
      livingMafia += 1;
    } else {
      livingNonMafia += 1;
    }
  }

  if (livingMafia === 0) {
    return 'civilians';
  }
  if (livingMafia >= livingNonMafia) {
    return 'mafia';
  }
  return null;
}
