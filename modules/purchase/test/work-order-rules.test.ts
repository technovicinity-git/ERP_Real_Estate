// P6-06 work order arithmetic: BOQ amounts, running bill measurement (cumulative, previous,
// overrun), deductions (retention, security money, VDS / TDS, advance recovery capped by what is
// outstanding and by what is left) and the vouchers of advances, running bills and releases.
import { describe, expect, it } from 'vitest';

import {
  advanceJournal,
  boqAmount,
  measuredLine,
  releaseJournal,
  runningBillDeductions,
  runningBillJournal,
} from '../src/work-order-rules.js';

const accounts = {
  wip: 'WIP',
  retention: 'RET',
  security: 'SEC',
  advance: 'ADV',
  vds: 'VDS',
  tds: 'TDS',
  payable: 'PAY',
};

describe('boqAmount', () => {
  it('is qty × rate rounded to the paisa', () => {
    expect(boqAmount('120.5', '850')).toBe('102425.00');
    expect(boqAmount('3.333', '1.005')).toBe('3.35');
  });
});

describe('measuredLine', () => {
  it('takes the cumulative value less the previous value', () => {
    const m = measuredLine({ boqQty: 100, rate: '1.005', previousQty: 1, cumulativeQty: 3 });
    // 3 × 1.005 = 3.015 → 3.02; 1 × 1.005 = 1.005 → 1.01; this bill = 2.01
    expect(m).toEqual({
      thisQty: '2.0000',
      amount: '2.01',
      limit: '100.0000',
      over: false,
      below: false,
    });
  });

  it('adds up across bills to the cumulative value exactly', () => {
    const steps = ['0.3333', '1.6667', '2.5', '3'];
    let previous = '0';
    let sum = 0;
    for (const cumulative of steps) {
      const m = measuredLine({
        boqQty: 3,
        rate: '999.99',
        previousQty: previous,
        cumulativeQty: cumulative,
      });
      sum += Math.round(Number(m.amount) * 100);
      previous = cumulative;
    }
    expect((sum / 100).toFixed(2)).toBe(boqAmount('3', '999.99'));
  });

  it('refuses more than the BOQ quantity unless the overrun allows it', () => {
    expect(measuredLine({ boqQty: 100, rate: 10, previousQty: 0, cumulativeQty: 101 }).over).toBe(
      true,
    );
    const m = measuredLine({
      boqQty: 100,
      rate: 10,
      previousQty: 0,
      cumulativeQty: 105,
      overrunPct: '5',
    });
    expect(m.over).toBe(false);
    expect(m.limit).toBe('105.0000');
    expect(
      measuredLine({
        boqQty: 100,
        rate: 10,
        previousQty: 0,
        cumulativeQty: '105.0001',
        overrunPct: 5,
      }).over,
    ).toBe(true);
  });

  it('flags measuring less than earlier bills took', () => {
    const m = measuredLine({ boqQty: 100, rate: 10, previousQty: 40, cumulativeQty: 30 });
    expect(m.below).toBe(true);
    expect(m.thisQty).toBe('-10.0000');
  });
});

describe('runningBillDeductions', () => {
  it('works out retention, security, VDS, TDS and the advance recovery on the gross', () => {
    const d = runningBillDeductions({
      gross: '500000.00',
      retentionPct: '5',
      securityPct: '2.5',
      advanceRecoveryPct: '10',
      advanceOutstanding: '200000.00',
      vdsPct: '7.5',
      tdsPct: '5',
    });
    expect(d).toEqual({
      retention: '25000.00',
      security: '12500.00',
      advanceRecovery: '50000.00',
      vds: '37500.00',
      tds: '25000.00',
      net: '350000.00',
      overGross: false,
    });
  });

  it('recovers no more than the advance still outstanding', () => {
    const d = runningBillDeductions({
      gross: '500000.00',
      retentionPct: '0',
      securityPct: '0',
      advanceRecoveryPct: '20',
      advanceOutstanding: '30000.00',
      vdsPct: '0',
      tdsPct: '0',
    });
    expect(d.advanceRecovery).toBe('30000.00');
    expect(d.net).toBe('470000.00');
  });

  it('recovers nothing without an advance', () => {
    const d = runningBillDeductions({
      gross: '1000.00',
      retentionPct: '10',
      securityPct: '0',
      advanceRecoveryPct: '20',
      advanceOutstanding: '0',
      vdsPct: '0',
      tdsPct: '0',
    });
    expect(d.advanceRecovery).toBe('0.00');
    expect(d.net).toBe('900.00');
  });

  it('never recovers more than is left, so the net is not negative', () => {
    const d = runningBillDeductions({
      gross: '1000.00',
      retentionPct: '40',
      securityPct: '30',
      advanceRecoveryPct: '50',
      advanceOutstanding: '9999.00',
      vdsPct: '10',
      tdsPct: '10',
    });
    expect(d.advanceRecovery).toBe('100.00');
    expect(d.net).toBe('0.00');
    expect(d.overGross).toBe(false);
  });

  it('flags deductions beyond the gross', () => {
    const d = runningBillDeductions({
      gross: '1000.00',
      retentionPct: '50',
      securityPct: '50',
      advanceRecoveryPct: '0',
      advanceOutstanding: '0',
      vdsPct: '10',
      tdsPct: '0',
    });
    expect(d.overGross).toBe(true);
    expect(d.advanceRecovery).toBe('0.00');
  });

  it('rounds each deduction to the paisa', () => {
    const d = runningBillDeductions({
      gross: '333.33',
      retentionPct: '5',
      securityPct: '2.5',
      advanceRecoveryPct: '10',
      advanceOutstanding: '1000',
      vdsPct: '7.5',
      tdsPct: '7',
    });
    expect(d.retention).toBe('16.67');
    expect(d.security).toBe('8.33');
    expect(d.vds).toBe('25.00');
    expect(d.tds).toBe('23.33');
    expect(d.advanceRecovery).toBe('33.33');
    expect(d.net).toBe('226.67');
  });
});

describe('journals', () => {
  it('posts a running bill: Dr WIP on the cost centre, credits on the contractor', () => {
    const lines = runningBillJournal({
      accounts,
      contractorId: 'C1',
      costCenterId: 'CC',
      narration: 'RB',
      gross: '500000.00',
      deductions: {
        retention: '25000.00',
        security: '12500.00',
        advanceRecovery: '50000.00',
        vds: '37500.00',
        tds: '25000.00',
        net: '350000.00',
      },
    });
    expect(lines).toEqual([
      { accountId: 'WIP', costCenterId: 'CC', debit: '500000.00', narration: 'RB' },
      { accountId: 'RET', partyId: 'C1', credit: '25000.00', narration: 'RB' },
      { accountId: 'SEC', partyId: 'C1', credit: '12500.00', narration: 'RB' },
      { accountId: 'ADV', partyId: 'C1', credit: '50000.00', narration: 'RB' },
      { accountId: 'VDS', partyId: 'C1', credit: '37500.00', narration: 'RB' },
      { accountId: 'TDS', partyId: 'C1', credit: '25000.00', narration: 'RB' },
      { accountId: 'PAY', partyId: 'C1', credit: '350000.00', narration: 'RB' },
    ]);
  });

  it('drops zero deductions', () => {
    const lines = runningBillJournal({
      accounts,
      contractorId: 'C1',
      costCenterId: 'CC',
      narration: '',
      gross: '100.00',
      deductions: {
        retention: '0.00',
        security: '0.00',
        advanceRecovery: '0.00',
        vds: '0.00',
        tds: '0.00',
        net: '100.00',
      },
    });
    expect(lines.map((l) => l.accountId)).toEqual(['WIP', 'PAY']);
  });

  it('posts an advance: Dr advance (contractor) / Cr the account paid from', () => {
    expect(
      advanceJournal({
        advanceAccountId: 'ADV',
        payFromAccountId: 'BANK',
        contractorId: 'C1',
        amount: '200000',
        narration: 'CA',
      }),
    ).toEqual([
      { accountId: 'ADV', partyId: 'C1', debit: '200000.00', narration: 'CA' },
      { accountId: 'BANK', credit: '200000.00', narration: 'CA' },
    ]);
  });

  it('releases retention and security, recovering an outstanding advance first', () => {
    const out = releaseJournal({
      accounts,
      contractorId: 'C1',
      retention: '25000.00',
      security: '12500.00',
      advanceOutstanding: '10000.00',
      narration: 'R',
    });
    expect(out.recovered).toBe('10000.00');
    expect(out.payable).toBe('27500.00');
    expect(out.lines).toEqual([
      { accountId: 'RET', partyId: 'C1', debit: '25000.00', narration: 'R' },
      { accountId: 'SEC', partyId: 'C1', debit: '12500.00', narration: 'R' },
      { accountId: 'ADV', partyId: 'C1', credit: '10000.00', narration: 'R' },
      { accountId: 'PAY', partyId: 'C1', credit: '27500.00', narration: 'R' },
    ]);
  });

  it('recovers no more than is released', () => {
    const out = releaseJournal({
      accounts,
      contractorId: 'C1',
      retention: '1000.00',
      security: '0.00',
      advanceOutstanding: '5000.00',
      narration: 'R',
    });
    expect(out.recovered).toBe('1000.00');
    expect(out.payable).toBe('0.00');
    expect(out.lines.map((l) => l.accountId)).toEqual(['RET', 'ADV']);
  });
});
