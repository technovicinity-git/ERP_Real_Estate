import { describe, expect, it } from 'vitest';

import {
  checkCommissionStages,
  commissionTotal,
  latestProgress,
  milestoneReached,
  pickCommissionRule,
  type ProgressEntry,
  splitCommission,
} from '../src/rules.js';

describe('commissions', () => {
  it('works out the total by percent, per sft or fixed', () => {
    expect(commissionTotal('percent', '1.5', '13775000', '1450')).toBe('206625.00');
    expect(commissionTotal('per_sft', '100', '13775000', '1450.0000')).toBe('145000.00');
    expect(commissionTotal('fixed', '50000', '13775000', null)).toBe('50000.00');
  });

  it('splits by stage share to the paisa, the remainder on the last stage', () => {
    const stages = [
      { trigger: 'booking_confirmed' as const, thresholdPercent: null, sharePercent: '33.33' },
      { trigger: 'collection_percent' as const, thresholdPercent: '30', sharePercent: '33.33' },
      { trigger: 'sale_made' as const, thresholdPercent: null, sharePercent: '33.34' },
    ];
    const parts = splitCommission('100000.01', stages);
    expect(parts).toEqual(['33330.00', '33330.00', '33340.01']);
    expect(splitCommission('0', [])).toEqual([]);
  });

  it('checks the stages add up to 100 and collection stages have a threshold', () => {
    expect(
      checkCommissionStages([
        { trigger: 'booking_confirmed', thresholdPercent: null, sharePercent: '50' },
        { trigger: 'collection_percent', thresholdPercent: '30', sharePercent: '50' },
      ]),
    ).toEqual([]);
    expect(
      checkCommissionStages([
        { trigger: 'collection_percent', thresholdPercent: null, sharePercent: '60' },
      ]).map((i) => i.code),
    ).toEqual(['required', 'sum_mismatch']);
    expect(checkCommissionStages([]).map((i) => i.code)).toEqual(['required']);
  });

  it('picks the most specific active rule', () => {
    const rules = [
      { id: 'any', projectId: null, agentId: null, active: true },
      { id: 'project', projectId: 'p1', agentId: null, active: true },
      { id: 'agent', projectId: null, agentId: 'a1', active: true },
      { id: 'both', projectId: 'p1', agentId: 'a1', active: false },
    ];
    expect(pickCommissionRule(rules, 'p1', 'a1')?.id).toBe('agent');
    expect(pickCommissionRule(rules, 'p1', 'a2')?.id).toBe('project');
    expect(pickCommissionRule(rules, 'p2', 'a2')?.id).toBe('any');
    expect(pickCommissionRule([], 'p1', 'a1')).toBeNull();
  });
});

describe('construction progress and milestones', () => {
  const e = (
    buildingId: string | null,
    workPackage: string,
    percent: string,
    progressDate: string,
    order = 0,
  ): ProgressEntry => ({ buildingId, workPackage, percent, progressDate, order });

  it('takes each building’s latest entry; project-wide entries count for all buildings', () => {
    const entries = [
      e(null, 'structure', '40', '2026-10-01'),
      e('A', 'structure', '80', '2026-11-01'),
      e('A', 'structure', '75', '2026-11-01', 1),
      e('B', 'plumbing', '90', '2026-11-05'),
    ];
    const latest = latestProgress(entries, 'structure', ['A', 'B']);
    expect(latest.get('A')).toBe('75.00');
    expect(latest.get('B')).toBe('40.00');
    expect(latestProgress(entries, 'lift', ['A']).get('A')).toBe('0.00');
  });

  it('reaches a milestone when every building (or its own building) meets the trigger', () => {
    const roof = { workPackage: 'roof_casting', triggerPercent: '100', buildingId: null };
    const entries = [e('A', 'roof_casting', '100', '2026-11-01')];
    expect(milestoneReached(roof, entries, ['A', 'B'])).toBe(false);
    expect(
      milestoneReached(roof, [...entries, e('B', 'roof_casting', '100', '2026-11-20')], ['A', 'B']),
    ).toBe(true);
    expect(milestoneReached({ ...roof, buildingId: 'A' }, entries, ['A', 'B'])).toBe(true);
    expect(
      milestoneReached({ workPackage: null, triggerPercent: null, buildingId: null }, entries, [
        'A',
      ]),
    ).toBe(false);
    expect(milestoneReached(roof, [e(null, 'roof_casting', '100', '2026-12-01')], ['A', 'B'])).toBe(
      true,
    );
  });
});
