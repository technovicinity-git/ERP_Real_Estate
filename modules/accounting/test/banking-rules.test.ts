import { describe, expect, it } from 'vitest';

import {
  guessColumns,
  isPdc,
  leafNumber,
  leafOf,
  leavesLeft,
  parseCsv,
  parseStatement,
  parseStatementAmount,
  parseStatementDate,
  reconciliationSummary,
  sameMoney,
  suggestMatches,
} from '../src/banking-rules.js';

describe('cheque leaves', () => {
  const book = { prefix: 'CA', firstNo: 98, lastNo: 105, nextNo: 100 };
  it('pads to the width of the last leaf and finds leaves of the book', () => {
    expect(leafNumber(book, 99)).toBe('CA099');
    expect(leafOf(book, 'CA099')).toBe(99);
    expect(leafOf(book, 'CA106')).toBeNull();
    expect(leafOf(book, 'XX100')).toBeNull();
    expect(leafOf({ ...book, prefix: null }, '0101')).toBe(101);
    expect(leavesLeft(book)).toBe(6);
    expect(leavesLeft({ ...book, nextNo: 106 })).toBe(0);
  });
  it('a PDC is pending and dated after today', () => {
    expect(isPdc({ status: 'pending', chequeDate: '2026-12-31' }, '2026-12-06')).toBe(true);
    expect(isPdc({ status: 'pending', chequeDate: '2026-12-06' }, '2026-12-06')).toBe(false);
    expect(isPdc({ status: 'cleared', chequeDate: '2026-12-31' }, '2026-12-06')).toBe(false);
  });
});

describe('CSV', () => {
  it('reads quotes, doubled quotes, CRLF and a BOM; detects ; and tab', () => {
    expect(parseCsv(String.fromCharCode(0xfeff) + 'a,b\r\n"x, y","say ""hi"""\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
  it('dates: ISO, dd/mm/yyyy, mm/dd/yyyy, month names, impossible dates', () => {
    expect(parseStatementDate('2026-07-05', 'dmy')).toBe('2026-07-05');
    expect(parseStatementDate('05/07/2026', 'dmy')).toBe('2026-07-05');
    expect(parseStatementDate('07/05/2026', 'mdy')).toBe('2026-07-05');
    expect(parseStatementDate('5-Jul-26', 'dmy')).toBe('2026-07-05');
    expect(parseStatementDate('05 July 2026 10:15', 'dmy')).toBe('2026-07-05');
    expect(parseStatementDate('31/02/2026', 'dmy')).toBeNull();
    expect(parseStatementDate('soon', 'dmy')).toBeNull();
  });
  it('amounts: lakh grouping, brackets, Dr/Cr, currency marks, exact decimals', () => {
    expect(parseStatementAmount('1,25,000.50')?.toFixed(2)).toBe('125000.50');
    expect(parseStatementAmount('(500.00)')?.toFixed(2)).toBe('-500.00');
    expect(parseStatementAmount('500 Dr')?.toFixed(2)).toBe('-500.00');
    expect(parseStatementAmount('Tk. 500 Cr')?.toFixed(2)).toBe('500.00');
    expect(parseStatementAmount('৳ 0.10')?.plus('0.20').toFixed(2)).toBe('0.30');
    expect(parseStatementAmount('')?.toFixed(2)).toBe('0.00');
    expect(parseStatementAmount('12.345')).toBeNull();
    expect(parseStatementAmount('abc')).toBeNull();
  });
  it('guesses common bank headers', () => {
    expect(
      guessColumns(['Txn Date', 'Particulars', 'Chq No', 'Debit', 'Credit', 'Balance']),
    ).toEqual({
      date: 'Txn Date',
      description: 'Particulars',
      reference: 'Chq No',
      withdrawal: 'Debit',
      deposit: 'Credit',
      balance: 'Balance',
    });
    expect(guessColumns(['Date', 'Narration', 'Amount'])).toMatchObject({ amount: 'Amount' });
  });
  it('parses a statement with a signed amount column; bad rows become errors', () => {
    const csv = [
      'Date,Details,Amount,Balance',
      '01/12/2026,Opening balance,,"10,000.00"',
      '02/12/2026,Deposit,"5,000.00","15,000.00"',
      '03/12/2026,Cheque 1001,-2500,"12,500.00"',
      '04/13/2026,Bad,100,',
      '05/12/2026,Odd,ten,',
    ].join('\n');
    const out = parseStatement(
      csv,
      { date: 'Date', description: 'Details', amount: 'Amount', balance: 'Balance' },
      'dmy',
    );
    expect(out.skipped).toBe(1);
    expect(out.lines).toEqual([
      expect.objectContaining({
        row: 3,
        txnDate: '2026-12-02',
        deposit: '5000.00',
        withdrawal: '0.00',
      }),
      expect.objectContaining({ row: 4, withdrawal: '2500.00', balance: '12500.00' }),
    ]);
    expect(out.errors.map((e) => e.path)).toEqual(['rows.5.date', 'rows.6.amount']);
    expect(out).toMatchObject({ from: '2026-12-02', to: '2026-12-03', closingBalance: '12500.00' });
  });
  it('reports an unknown column and a missing amount mapping', () => {
    expect(parseStatement('Date,X\n', { date: 'When' }, 'dmy').errors[0]?.code).toBe(
      'unknown_column',
    );
    expect(parseStatement('Date,X\n', { date: 'Date' }, 'dmy').errors[0]?.path).toBe(
      'columns.amount',
    );
  });
});

describe('matching', () => {
  const book = [
    { id: 'b1', postingDate: '2026-12-01', debit: '5000.00', credit: '0.00', chequeNo: '0001234' },
    { id: 'b2', postingDate: '2026-12-01', debit: '0.00', credit: '700.00' },
    { id: 'b3', postingDate: '2026-12-02', debit: '0.00', credit: '700.00' },
    { id: 'b4', postingDate: '2026-11-01', debit: '0.00', credit: '99.00' },
  ];
  const lines = [
    {
      id: 's1',
      txnDate: '2026-12-04',
      deposit: '5000.00',
      withdrawal: '0.00',
      reference: 'CLG 1234',
    },
    { id: 's2', txnDate: '2026-12-02', deposit: '0.00', withdrawal: '700.00' },
    { id: 's3', txnDate: '2026-12-20', deposit: '0.00', withdrawal: '99.00' },
    { id: 's4', txnDate: '2026-12-01', deposit: '5000.00', withdrawal: '0.00' },
  ];
  it('a cheque number is matched by its digits, never read as a pattern (P9-08)', () => {
    const odd = [
      { id: 'x', postingDate: '2026-12-01', debit: '10.00', credit: '0.00', chequeNo: '(a+)+$' },
    ];
    const stmt = [
      {
        id: 'y',
        txnDate: '2026-12-30',
        deposit: '10.00',
        withdrawal: '0.00',
        reference: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!',
      },
    ];
    const started = Date.now();
    expect(suggestMatches(odd, stmt)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
    const prefixed = [
      { id: 'p', postingDate: '2026-12-01', debit: '10.00', credit: '0.00', chequeNo: 'CHQ-0042' },
    ];
    const ref = [
      { id: 'q', txnDate: '2026-12-25', deposit: '10.00', withdrawal: '0.00', reference: 'CLG 42' },
    ];
    expect(suggestMatches(prefixed, ref)).toEqual([
      expect.objectContaining({ reason: 'cheque_no' }),
    ]);
  });

  it('cheque number wins, then the closest date; one-to-one; outside the window none', () => {
    const out = suggestMatches(book, lines);
    expect(out).toContainEqual(
      expect.objectContaining({ ledgerEntryId: 'b1', statementLineId: 's1', reason: 'cheque_no' }),
    );
    expect(out).toContainEqual(
      expect.objectContaining({ ledgerEntryId: 'b3', statementLineId: 's2', days: 0 }),
    );
    expect(out.find((m) => m.ledgerEntryId === 'b2')).toBeUndefined();
    expect(out.find((m) => m.ledgerEntryId === 'b4')).toBeUndefined();
    expect(sameMoney(book[0]!, lines[3]!)).toBe(true);
    expect(sameMoney(book[1]!, lines[0]!)).toBe(false);
  });
  it('summary: book − uncleared deposits + unpresented payments vs the bank', () => {
    expect(
      reconciliationSummary({
        bookBalance: '37385.00',
        uncleared: [
          { debit: '50000.00', credit: '0.00' },
          { debit: '0.00', credit: '12500.00' },
        ],
        statementBalance: '-115.00',
      }),
    ).toEqual({
      bookBalance: '37385.00',
      unclearedDeposits: '50000.00',
      unpresentedPayments: '12500.00',
      expectedBankBalance: '-115.00',
      statementBalance: '-115.00',
      difference: '0.00',
    });
    expect(
      reconciliationSummary({ bookBalance: '1', uncleared: [], statementBalance: null }).difference,
    ).toBeNull();
  });
});
