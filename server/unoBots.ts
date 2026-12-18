import {
  UNO_COLORS,
  canPlayUnoCard,
  getUnoCardPointValue,
  isWildCard,
  type UnoBotDifficulty,
  type UnoBotPersona,
  type UnoCard,
  type UnoColor,
  type UnoDirection,
} from '../src/shared/unoEngine.ts';

export const UNO_BOT_PERSONAS: UnoBotPersona[] = [
  'Smart Bot',
  'Lucky Bot',
  'Master Bot',
];

export interface UnoBotOpponentSummary {
  seat: number;
  cardCount: number;
  saidUno: boolean;
}

export type UnoBotTurnDecision =
  | { type: 'play'; cardId: string; chosenColor?: UnoColor }
  | { type: 'draw' }
  | { type: 'pass' };

function chooseDominantColor(
  hand: ReadonlyArray<UnoCard>,
  excludeCardId?: string,
): UnoColor {
  const counts: Record<UnoColor, number> = {
    red: 0,
    blue: 0,
    green: 0,
    yellow: 0,
  };
  for (const card of hand) {
    if (card.id === excludeCardId) continue;
    if (card.color !== 'wild') {
      counts[card.color] += 1;
    }
  }
  let bestColor: UnoColor = UNO_COLORS[Math.floor(Math.random() * UNO_COLORS.length)];
  let bestCount = -1;
  for (const c of UNO_COLORS) {
    if (counts[c] > bestCount) {
      bestCount = counts[c];
      bestColor = c;
    }
  }
  return bestColor;
}

export function chooseUnoBotMove(params: {
  difficulty: UnoBotDifficulty;
  persona: UnoBotPersona;
  ownSeat: number;
  totalSeats: number;
  direction: UnoDirection;
  ownHand: ReadonlyArray<UnoCard>;
  topCard: UnoCard;
  activeColor: UnoColor;
  drawnPlayableCardId: string | null;
  opponents: ReadonlyArray<UnoBotOpponentSummary>;
}): UnoBotTurnDecision {
  const {
    difficulty,
    persona,
    ownSeat,
    totalSeats,
    direction,
    ownHand,
    topCard,
    activeColor,
    drawnPlayableCardId,
    opponents,
  } = params;

  // If bot just drew a playable card, decide whether to play it immediately or pass
  if (drawnPlayableCardId) {
    const drawnCard = ownHand.find((c) => c.id === drawnPlayableCardId);
    if (drawnCard && canPlayUnoCard(drawnCard, topCard, activeColor)) {
      if (difficulty === 'easy' && drawnCard.value === 'wild4' && Math.random() < 0.25) {
        return { type: 'pass' };
      }
      return {
        type: 'play',
        cardId: drawnCard.id,
        chosenColor: isWildCard(drawnCard)
          ? chooseDominantColor(ownHand, drawnCard.id)
          : undefined,
      };
    }
    return { type: 'pass' };
  }

  const legalCards = ownHand.filter((c) =>
    canPlayUnoCard(c, topCard, activeColor),
  );
  if (legalCards.length === 0) {
    return { type: 'draw' };
  }

  if (legalCards.length === 1) {
    const only = legalCards[0];
    return {
      type: 'play',
      cardId: only.id,
      chosenColor: isWildCard(only)
        ? chooseDominantColor(ownHand, only.id)
        : undefined,
    };
  }

  // Identify next opponent in current direction (only public cardCount)
  const nextSeat = (ownSeat + direction + totalSeats) % totalSeats;
  const nextOpponent = opponents.find((o) => o.seat === nextSeat);
  const lowestOpponentCards = opponents.reduce(
    (min, o) => Math.min(min, o.cardCount),
    99,
  );
  const nextPlayerLow = (nextOpponent?.cardCount ?? 99) <= 2 || lowestOpponentCards === 1;

  if (difficulty === 'easy') {
    const nonWild = legalCards.filter((c) => !isWildCard(c));
    const pool = nonWild.length > 0 && Math.random() < 0.75 ? nonWild : legalCards;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return {
      type: 'play',
      cardId: chosen.id,
      chosenColor: isWildCard(chosen)
        ? chooseDominantColor(ownHand, chosen.id)
        : undefined,
    };
  }

  const hasPreviousColor = ownHand.some((c) => c.color === activeColor);
  const scored = legalCards.map((card) => {
    let score = getUnoCardPointValue(card);

    // Prefer holding wild/wild4 unless needed or player has few cards
    if (card.value === 'wild') score -= difficulty === 'hard' ? 22 : 12;
    if (card.value === 'wild4') {
      // Avoid bluffing wild4 on hard if holding activeColor unless opponent is about to win
      if (hasPreviousColor && !nextPlayerLow) {
        score -= 48;
      } else {
        score -= 18;
      }
    }

    // Attack next opponent if they are close to winning!
    if (nextPlayerLow) {
      if (card.value === 'draw2') score += 45;
      if (card.value === 'wild4') score += 42;
      if (card.value === 'skip') score += 36;
      if (card.value === 'reverse') {
        score += totalSeats === 2 ? 36 : 24;
      }
    } else if (totalSeats === 2 && card.value === 'reverse') {
      // In 2-player UNO, Reverse gives an extra immediate turn
      score += 18;
    }

    // Persona flavor
    if (persona === 'Master Bot' && card.color !== 'wild') {
      const sameColorCount = ownHand.filter((c) => c.color === card.color).length;
      score += sameColorCount * 4;
    } else if (persona === 'Lucky Bot') {
      score += Math.random() * 8;
    } else if (persona === 'Smart Bot' && !isWildCard(card)) {
      score += 6;
    }

    return { card, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].card;

  return {
    type: 'play',
    cardId: best.id,
    chosenColor: isWildCard(best)
      ? chooseDominantColor(ownHand, best.id)
      : undefined,
  };
}

export function chooseUnoBotWild4Challenge(params: {
  difficulty: UnoBotDifficulty;
  playedByCardCount: number;
}): boolean {
  if (params.difficulty === 'easy') {
    return Math.random() < 0.25;
  }
  if (params.difficulty === 'medium') {
    return params.playedByCardCount <= 2 ? Math.random() < 0.4 : Math.random() < 0.2;
  }
  // Hard bot only challenges strategically (never peeks at opponent cards)
  return params.playedByCardCount <= 2 ? Math.random() < 0.45 : Math.random() < 0.22;
}

export function shouldBotRememberUnoCall(difficulty: UnoBotDifficulty): boolean {
  if (difficulty === 'easy') return Math.random() < 0.55;
  if (difficulty === 'medium') return Math.random() < 0.85;
  return Math.random() < 0.96;
}
