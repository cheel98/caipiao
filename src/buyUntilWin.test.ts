import { describe, expect, it } from 'vitest';
import {
  appendBuyUntilWinRun,
  buyUntilWinMidHitLimit,
  buyUntilWinRecordLimit,
  createBuyUntilWinRecord,
  emptyBuyUntilWinStorage,
  getBuyUntilWinPrizeTiers,
  simulateBuyUntilWinSteps,
  type BuyUntilWinMode,
} from './buyUntilWin';
import type {
  LotteryGame,
  LotteryTicket,
  PrizeLine,
  WinningNumber,
} from './lotteryTypes';

const TICKET_NUMBER = 1;
const JACKPOT_NUMBER = 9;

function analyzeFakeTicket(ticket: LotteryTicket, winningNumber: WinningNumber): PrizeLine[] {
  const winningValue = winningNumber.numbers[0]?.[0];
  const hit = ticket.selections[0]?.[0] === winningValue;
  const jackpotHit = winningValue === JACKPOT_NUMBER;
  return [
    { key: '6', label: '小奖', rule: '', count: hit ? 1 : 0, unitPrize: 5, amount: hit ? 5 : 0 },
    {
      key: '1',
      label: '一等奖',
      rule: '',
      count: jackpotHit ? 1 : 0,
      unitPrize: 5_000_000,
      amount: jackpotHit ? 5_000_000 : 0,
    },
  ];
}

function createFakeGame(winningSequence: number[]): LotteryGame {
  let round = 0;
  return {
    id: 'ssq',
    name: '测试彩种',
    shortName: '测试',
    subtitle: '',
    ruleVersion: 'test',
    sourceUrl: '',
    pricePerBet: 2,
    plays: [{ id: 'single', name: '单式测试', description: '', zones: [] }],
    createWinningNumber: () => {
      const value = winningSequence[round % winningSequence.length];
      round += 1;
      return { lotteryId: 'ssq', numbers: [[value]], updatedAt: 0 };
    },
    calculateBetCount: () => 1,
    createRandomTicket: (_playType, _counts, appended, id): LotteryTicket => ({
      id,
      lotteryId: 'ssq',
      playType: 'single',
      selections: [[TICKET_NUMBER]],
      multiplier: 1,
      betCount: 1,
      cost: appended ? 3 : 2,
      appended,
    }),
    createManualTicket: () => null,
    analyzeTicket: analyzeFakeTicket,
    summarizePrizes: () => [],
    formatWinningNumber: (winningNumber) => winningNumber.numbers,
  };
}

function runSimulation(
  game: LotteryGame,
  winMode: BuyUntilWinMode,
  purchaseLimit: number,
  midHitEnabled = false,
  midHitThreshold = 0,
) {
  const iterator = simulateBuyUntilWinSteps(game, 'single', [], false, {
    winMode,
    purchaseLimit,
    midHitEnabled,
    midHitThreshold,
  });
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}

describe('buy until win simulation', () => {
  it('stops at the first winning purchase and records the total cost', () => {
    const game = createFakeGame([2, 3, 1]);
    const result = runSimulation(game, 'any', 10);
    expect(result.won).toBe(true);
    expect(result.purchaseCount).toBe(3);
    expect(result.totalCost).toBe(6);
    expect(result.totalPrize).toBe(5);
    expect(result.hitPurchaseLimit).toBe(false);
    expect(result.ticket?.id).toBe(3);
    expect(result.winningNumber?.numbers[0][0]).toBe(1);
    expect(result.midHits).toHaveLength(0);
  });

  it('keeps buying in jackpot mode until the top prize or the purchase limit', () => {
    const smallWin = runSimulation(createFakeGame([1]), 'any', 5);
    expect(smallWin.won).toBe(true);
    expect(smallWin.purchaseCount).toBe(1);

    const jackpot = runSimulation(createFakeGame([9, 2, 2]), 'jackpot', 5);
    expect(jackpot.won).toBe(true);
    expect(jackpot.purchaseCount).toBe(1);
    expect(jackpot.totalPrize).toBe(5_000_000);

    const capped = runSimulation(createFakeGame([2]), 'jackpot', 4);
    expect(capped.won).toBe(false);
    expect(capped.hitPurchaseLimit).toBe(true);
    expect(capped.purchaseCount).toBe(4);
    expect(capped.totalCost).toBe(8);
    expect(capped.totalPrize).toBe(0);
  });

  it('keeps the selected ticket until it hits the target prize tier', () => {
    const game = createFakeGame([2, 3, 1]);
    const heldTicket = game.createRandomTicket('single', [], false, 99);
    const iterator = simulateBuyUntilWinSteps(game, 'single', [], false, {
      winMode: 'held',
      purchaseLimit: 10,
      midHitEnabled: false,
      midHitThreshold: 0,
      targetPrizeKey: '6',
      fixedTicket: heldTicket,
    });
    let step = iterator.next();
    while (!step.done) step = iterator.next();
    expect(step.value.won).toBe(true);
    expect(step.value.purchaseCount).toBe(3);
    expect(step.value.totalCost).toBe(6);
    expect(step.value.totalPrize).toBe(5);
    expect(step.value.ticket?.id).toBe(99);
    expect(step.value.prizeLines[0].key).toBe('6');

    const tiers = getBuyUntilWinPrizeTiers(game, 'single');
    expect(tiers).toEqual([
      { key: '6', label: '小奖' },
      { key: '1', label: '一等奖' },
    ]);
  });

  it('records mid-run winning tickets above the configured threshold', () => {
    const recorded = runSimulation(createFakeGame([1, 9, 2]), 'jackpot', 10, true, 0);
    expect(recorded.won).toBe(true);
    expect(recorded.purchaseCount).toBe(2);
    expect(recorded.midHits).toHaveLength(1);
    expect(recorded.midHits[0]).toMatchObject({
      purchaseCount: 1,
      totalCost: 2,
      totalPrize: 5,
    });
    expect(recorded.midHits[0].labels).toEqual(['小奖']);

    const filtered = runSimulation(createFakeGame([1, 9]), 'jackpot', 10, true, 10);
    expect(filtered.won).toBe(true);
    expect(filtered.purchaseCount).toBe(2);
    expect(filtered.midHits).toHaveLength(0);

    const disabled = runSimulation(createFakeGame([1, 9]), 'jackpot', 10, false, 0);
    expect(disabled.won).toBe(true);
    expect(disabled.midHits).toHaveLength(0);
  });

  it('caps the number of recorded mid-run winning tickets', () => {
    const capped = runSimulation(createFakeGame([1, 2]), 'jackpot', 100, true, 0);
    expect(capped.won).toBe(false);
    expect(capped.midHits).toHaveLength(buyUntilWinMidHitLimit);
    expect(capped.midHits[buyUntilWinMidHitLimit - 1].purchaseCount).toBe(39);
  });

  it('charges the appended price per purchase', () => {
    const iterator = simulateBuyUntilWinSteps(createFakeGame([1]), 'single', [], true, {
      winMode: 'any',
      purchaseLimit: 5,
      midHitEnabled: false,
      midHitThreshold: 0,
    });
    const step = iterator.next();
    if (!step.done) throw new Error('simulation should finish immediately');
    expect(step.value.won).toBe(true);
    expect(step.value.totalCost).toBe(3);
  });

  it('yields progress with the current ticket and winning number', () => {
    const iterator = simulateBuyUntilWinSteps(createFakeGame([2]), 'single', [], false, {
      winMode: 'jackpot',
      purchaseLimit: 2500,
      midHitEnabled: false,
      midHitThreshold: 0,
    });
    let step = iterator.next();
    if (step.done) throw new Error('expected progress updates');
    expect(step.value.purchased).toBe(16);
    expect(step.value.totalCost).toBe(32);
    expect(step.value.ticket?.id).toBe(16);
    expect(step.value.winningNumber?.numbers[0][0]).toBe(2);
    expect(step.value.midHitCount).toBe(0);
    expect(step.value.latestMidHit).toBeNull();
    step = iterator.next();
    if (step.done) throw new Error('expected more progress updates');
    expect(step.value.purchased).toBe(32);
    expect(step.value.totalCost).toBe(64);
    let last = iterator.next();
    while (!last.done) last = iterator.next();
    expect(last.value.purchaseCount).toBe(2500);
    expect(last.value.totalCost).toBe(5000);
    expect(last.value.won).toBe(false);
  });

  it('creates records and keeps storage totals with a capped record list', () => {
    const game = createFakeGame([1]);
    const result = runSimulation(game, 'any', 5);
    const record = createBuyUntilWinRecord(game, 'single', false, 'any', result);
    expect(record.lotteryId).toBe('ssq');
    expect(record.playName).toBe('单式测试');
    expect(record.purchaseCount).toBe(1);
    expect(record.totalCost).toBe(2);

    let storage = emptyBuyUntilWinStorage();
    storage = appendBuyUntilWinRun(storage, record);
    storage = appendBuyUntilWinRun(storage, { ...record, id: 'record-2' });
    expect(storage.records[0].id).toBe('record-2');
    expect(storage.totals).toEqual({
      runs: 2,
      wins: 2,
      purchases: 2,
      totalCost: 4,
      totalPrize: 10,
    });

    for (let index = 0; index < buyUntilWinRecordLimit + 3; index += 1) {
      storage = appendBuyUntilWinRun(storage, { ...record, id: `bulk-${index}` });
    }
    expect(storage.records).toHaveLength(buyUntilWinRecordLimit);
    expect(storage.records[0].id).toBe(`bulk-${buyUntilWinRecordLimit + 2}`);
  });
});
