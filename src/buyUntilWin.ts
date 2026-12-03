import { getPlay, lotteryIds } from './lotteryRules';
import type {
  LotteryGame,
  LotteryId,
  LotteryTicket,
  PrizeLine,
  WinningNumber,
} from './lotteryTypes';

export type BuyUntilWinMode = 'any' | 'jackpot' | 'held';

export interface BuyUntilWinPrizeTier {
  key: string;
  label: string;
}

export interface BuyUntilWinMidHit {
  purchaseCount: number;
  totalCost: number;
  totalPrize: number;
  labels: string[];
  ticket: LotteryTicket;
  winningNumber: WinningNumber;
}

export interface BuyUntilWinStep {
  purchased: number;
  totalCost: number;
  ticket: LotteryTicket | null;
  winningNumber: WinningNumber | null;
  midHitCount: number;
  latestMidHit: BuyUntilWinMidHit | null;
}

export interface BuyUntilWinOptions {
  winMode: BuyUntilWinMode;
  purchaseLimit: number;
  midHitEnabled: boolean;
  midHitThreshold: number;
  targetPrizeKey?: string;
  fixedTicket?: LotteryTicket | null;
}

export interface BuyUntilWinResult {
  won: boolean;
  purchaseCount: number;
  totalCost: number;
  totalPrize: number;
  prizeLines: PrizeLine[];
  ticket: LotteryTicket | null;
  winningNumber: WinningNumber | null;
  hitPurchaseLimit: boolean;
  purchaseLimit: number;
  midHits: BuyUntilWinMidHit[];
}

export interface BuyUntilWinRecord {
  id: string;
  lotteryId: LotteryId;
  playType: string;
  playName: string;
  appended: boolean;
  winMode: BuyUntilWinMode;
  targetPrizeLabel?: string;
  purchaseCount: number;
  totalCost: number;
  totalPrize: number;
  won: boolean;
  hitPurchaseLimit: boolean;
  purchaseLimit: number;
  finishedAt: number;
  ticket: LotteryTicket | null;
  winningNumber: WinningNumber | null;
  midHits: BuyUntilWinMidHit[];
}

export interface BuyUntilWinTotals {
  runs: number;
  wins: number;
  purchases: number;
  totalCost: number;
  totalPrize: number;
}

export interface BuyUntilWinStorage {
  totals: BuyUntilWinTotals;
  records: BuyUntilWinRecord[];
}

export const buyUntilWinRecordLimit = 20;
export const buyUntilWinAnyPurchaseLimit = 1_000_000;
export const buyUntilWinJackpotPurchaseLimit = 100_000_000;
export const buyUntilWinMidHitLimit = 20;

// 每 16 次购买同步一次界面，控制生成器开销的同时保证号码实时可见。
const yieldInterval = 16;

export function emptyBuyUntilWinTotals(): BuyUntilWinTotals {
  return { runs: 0, wins: 0, purchases: 0, totalCost: 0, totalPrize: 0 };
}

export function emptyBuyUntilWinStorage(): BuyUntilWinStorage {
  return { totals: emptyBuyUntilWinTotals(), records: [] };
}

export function emptyBuyUntilWinStorageMap(): Record<LotteryId, BuyUntilWinStorage> {
  return Object.fromEntries(
    lotteryIds.map((lotteryId) => [lotteryId, emptyBuyUntilWinStorage()]),
  ) as Record<LotteryId, BuyUntilWinStorage>;
}

export function appendBuyUntilWinRun(
  storage: BuyUntilWinStorage,
  record: BuyUntilWinRecord,
): BuyUntilWinStorage {
  return {
    totals: {
      runs: storage.totals.runs + 1,
      wins: storage.totals.wins + (record.won ? 1 : 0),
      purchases: storage.totals.purchases + record.purchaseCount,
      totalCost: storage.totals.totalCost + record.totalCost,
      totalPrize: storage.totals.totalPrize + record.totalPrize,
    },
    records: [record, ...storage.records].slice(0, buyUntilWinRecordLimit),
  };
}

export function createBuyUntilWinRecord(
  game: LotteryGame,
  playType: string,
  appended: boolean,
  winMode: BuyUntilWinMode,
  result: BuyUntilWinResult,
  targetPrizeLabel = '',
): BuyUntilWinRecord {
  const finishedAt = Date.now();
  return {
    id: `${game.id}-${finishedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    lotteryId: game.id,
    playType,
    playName: getPlay(game, playType).name,
    appended,
    winMode,
    targetPrizeLabel,
    purchaseCount: result.purchaseCount,
    totalCost: result.totalCost,
    totalPrize: result.totalPrize,
    won: result.won,
    hitPurchaseLimit: result.hitPurchaseLimit,
    purchaseLimit: result.purchaseLimit,
    finishedAt,
    ticket: result.ticket,
    winningNumber: result.winningNumber,
    midHits: result.midHits,
  };
}

export function getBuyUntilWinPrizeTiers(
  game: LotteryGame,
  playType: string,
): BuyUntilWinPrizeTier[] {
  const play = getPlay(game, playType);
  const selections = play.zones.map((zone) => (
    Array.from({ length: zone.max - zone.min + 1 }, (_, index) => zone.min + index)
      .slice(0, zone.pickMax)
  ));
  const sampleTicket: LotteryTicket = {
    id: 0,
    lotteryId: game.id,
    playType: play.id,
    selections,
    multiplier: 1,
    betCount: Math.max(1, game.calculateBetCount(playType, selections)),
    cost: 0,
    appended: false,
  };
  return game.analyzeTicket(sampleTicket, game.createWinningNumber())
    .filter((line) => line.unitPrize > 0)
    .map((line) => ({ key: line.key, label: line.label }));
}

function hasTopPrize(lines: PrizeLine[], hitLines: PrizeLine[]): boolean {
  const topUnitPrize = lines.reduce((max, line) => Math.max(max, line.unitPrize), 0);
  return topUnitPrize > 0
    && hitLines.some((line) => line.unitPrize >= topUnitPrize);
}

export function* simulateBuyUntilWinSteps(
  game: LotteryGame,
  playType: string,
  selectedCounts: number[],
  appended: boolean,
  options: BuyUntilWinOptions,
): Generator<BuyUntilWinStep, BuyUntilWinResult, void> {
  const { winMode, purchaseLimit, midHitEnabled, midHitThreshold, targetPrizeKey, fixedTicket } = options;
  if (winMode === 'held' && (!fixedTicket || !targetPrizeKey)) {
    throw new Error('守号模式必须提供守号号码和目标奖级');
  }
  let totalCost = 0;
  let ticketId = 1;
  const midHits: BuyUntilWinMidHit[] = [];
  for (let purchased = 1; purchased <= purchaseLimit; purchased += 1) {
    const ticket = fixedTicket ?? game.createRandomTicket(playType, selectedCounts, appended, ticketId);
    ticketId += 1;
    totalCost += ticket.cost;
    const winningNumber = game.createWinningNumber();
    const lines = game.analyzeTicket(ticket, winningNumber);
    const hitLines = lines.filter((line) => line.count > 0);
    if (hitLines.length > 0) {
      const hitAmount = hitLines.reduce((total, line) => total + line.amount, 0);
      const matchedTarget = winMode === 'held'
        && hitLines.some((line) => line.key === targetPrizeKey);
      if (winMode === 'any' || hasTopPrize(lines, hitLines) || matchedTarget) {
        return {
          won: true,
          purchaseCount: purchased,
          totalCost,
          totalPrize: hitAmount,
          prizeLines: hitLines,
          ticket,
          winningNumber,
          hitPurchaseLimit: false,
          purchaseLimit,
          midHits,
        };
      }
      if (
        midHitEnabled
        && hitAmount >= midHitThreshold
        && midHits.length < buyUntilWinMidHitLimit
      ) {
        midHits.push({
          purchaseCount: purchased,
          totalCost,
          totalPrize: hitAmount,
          labels: hitLines.map((line) => line.label),
          ticket,
          winningNumber,
        });
      }
    }
    if (purchased % yieldInterval === 0) {
      yield {
        purchased,
        totalCost,
        ticket,
        winningNumber,
        midHitCount: midHits.length,
        latestMidHit: midHits.length > 0 ? midHits[midHits.length - 1] : null,
      };
    }
  }
  return {
    won: false,
    purchaseCount: purchaseLimit,
    totalCost,
    totalPrize: 0,
    prizeLines: [],
    ticket: null,
    winningNumber: null,
    hitPurchaseLimit: true,
    purchaseLimit,
    midHits,
  };
}
