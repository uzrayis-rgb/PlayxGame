export type UnoColor = 'red' | 'blue' | 'green' | 'yellow';
export type UnoCardColor = UnoColor | 'wild';

export type UnoCardValue =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4';

export interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoCardValue;
}

export type UnoMode = 'friends' | 'random' | 'bots';
export type UnoPlayerCount = 2 | 3 | 4;
export type UnoBotDifficulty = 'easy' | 'medium' | 'hard';
export type UnoBotPersona = 'Smart Bot' | 'Lucky Bot' | 'Master Bot';
export type UnoDirection = 1 | -1;

export const UNO_COLORS: readonly UnoColor[] = ['red', 'blue', 'green', 'yellow'];

export const UNO_COLOR_LABELS_RU: Record<UnoColor, string> = {
  red: 'Красный',
  blue: 'Синий',
  green: 'Зелёный',
  yellow: 'Жёлтый',
};

export function isWildCard(card: Pick<UnoCard, 'value' | 'color'>): boolean {
  return card.color === 'wild' || card.value === 'wild' || card.value === 'wild4';
}

export function getUnoCardPointValue(card: Pick<UnoCard, 'value'>): number {
  switch (card.value) {
    case 'wild':
    case 'wild4':
      return 50;
    case 'skip':
    case 'reverse':
    case 'draw2':
      return 20;
    default: {
      const parsed = Number.parseInt(card.value, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    }
  }
}

export function sumHandPoints(hand: ReadonlyArray<Pick<UnoCard, 'value'>>): number {
  let total = 0;
  for (const c of hand) {
    total += getUnoCardPointValue(c);
  }
  return total;
}

export function shuffleCards<T>(cards: ReadonlyArray<T>): T[] {
  const arr = [...cards];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Creates a standard 108-card UNO deck:
 * - For each of 4 colors (red, blue, green, yellow):
 *   - 1x '0'
 *   - 2x '1'..'9'
 *   - 2x 'skip', 2x 'reverse', 2x 'draw2'
 * - 4x 'wild', 4x 'wild4'
 */
export function createStandardUnoDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  let seq = 1;

  for (const color of UNO_COLORS) {
    deck.push({ id: `u_${seq++}_${color}_0`, color, value: '0' });
    for (let num = 1; num <= 9; num++) {
      const val = String(num) as UnoCardValue;
      deck.push({ id: `u_${seq++}_${color}_${val}_a`, color, value: val });
      deck.push({ id: `u_${seq++}_${color}_${val}_b`, color, value: val });
    }
    for (const action of ['skip', 'reverse', 'draw2'] as const) {
      deck.push({ id: `u_${seq++}_${color}_${action}_a`, color, value: action });
      deck.push({ id: `u_${seq++}_${color}_${action}_b`, color, value: action });
    }
  }

  for (let i = 0; i < 4; i++) {
    deck.push({ id: `u_${seq++}_wild_${i}`, color: 'wild', value: 'wild' });
    deck.push({ id: `u_${seq++}_wild4_${i}`, color: 'wild', value: 'wild4' });
  }

  return shuffleCards(deck);
}

export function canPlayUnoCard(
  card: Pick<UnoCard, 'color' | 'value'>,
  topCard: Pick<UnoCard, 'color' | 'value'>,
  activeColor: UnoColor,
): boolean {
  if (isWildCard(card)) return true;
  if (card.color === activeColor) return true;
  if (card.value === topCard.value) return true;
  return false;
}

export function hasMatchingColorInHand(
  hand: ReadonlyArray<Pick<UnoCard, 'color'>>,
  color: UnoColor,
): boolean {
  return hand.some((c) => c.color === color);
}

export function pickInitialTopDiscardCard(deck: UnoCard[]): {
  topCard: UnoCard;
  activeColor: UnoColor;
  remainingDeck: UnoCard[];
} {
  const pool = [...deck];
  // Prefer a plain number card (0-9) for an unambiguous fair first turn
  const idx = pool.findIndex(
    (c) => c.color !== 'wild' && /^[0-9]$/.test(c.value),
  );
  const chosenIdx = idx >= 0 ? idx : 0;
  const [topCard] = pool.splice(chosenIdx, 1);
  const activeColor: UnoColor =
    topCard.color === 'wild' ? UNO_COLORS[0] : topCard.color;
  return {
    topCard,
    activeColor,
    remainingDeck: pool,
  };
}

export function drawFromUnoPiles(
  drawPile: UnoCard[],
  discardPile: UnoCard[],
  count: number,
): {
  drawn: UnoCard[];
  drawPile: UnoCard[];
  discardPile: UnoCard[];
  reshuffled: boolean;
} {
  let nextDraw = [...drawPile];
  let nextDiscard = [...discardPile];
  const drawn: UnoCard[] = [];
  let reshuffled = false;

  for (let i = 0; i < count; i++) {
    if (nextDraw.length === 0) {
      if (nextDiscard.length <= 1) {
        break;
      }
      const topCard = nextDiscard[nextDiscard.length - 1];
      const underTop = nextDiscard.slice(0, -1);
      nextDraw = shuffleCards(underTop);
      nextDiscard = [topCard];
      reshuffled = true;
    }
    const card = nextDraw.pop();
    if (card) {
      drawn.push(card);
    }
  }

  return {
    drawn,
    drawPile: nextDraw,
    discardPile: nextDiscard,
    reshuffled,
  };
}

export function stepSeatIndex(
  currentSeat: number,
  totalSeats: number,
  direction: UnoDirection,
  steps = 1,
): number {
  if (totalSeats <= 0) return 0;
  const delta = (direction * steps) % totalSeats;
  return (currentSeat + delta + totalSeats * 4) % totalSeats;
}

export function formatUnoCardLabelRu(card: Pick<UnoCard, 'color' | 'value'>): string {
  const colorName =
    card.color === 'wild' ? 'Дикая' : UNO_COLOR_LABELS_RU[card.color];
  switch (card.value) {
    case 'skip':
      return `${colorName} · Пропуск хода`;
    case 'reverse':
      return `${colorName} · Реверс`;
    case 'draw2':
      return `${colorName} · +2 карты`;
    case 'wild':
      return 'Выбор цвета (Wild)';
    case 'wild4':
      return 'Дикая +4 (Wild Draw Four)';
    default:
      return `${colorName} ${card.value}`;
  }
}
