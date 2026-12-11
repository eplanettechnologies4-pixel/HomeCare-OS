import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClosingPKR,
  formatClosingTimeLabel,
  computeCashCounted,
  isLegacyEmptyReport,
  formStateFromReport,
  validateClosingSheetForm,
  buildClosingSheetPayload,
  buildFullPharmacyCsv,
} from '../pharmacyClosingSheetHelpers.js';

describe('pharmacyClosingSheetHelpers', () => {
  it('formats PKR values cleanly including zeros, negatives, decimals, and missing', () => {
    assert.equal(formatClosingPKR(0), 'PKR 0');
    assert.equal(formatClosingPKR(25000), 'PKR 25,000');
    assert.equal(formatClosingPKR('1234.50', { showDecimals: true }), 'PKR 1,234.50');
    assert.equal(formatClosingPKR(-500), '-PKR 500');
    assert.equal(formatClosingPKR(null), 'Not available');
  });

  it('computes cash counted (counter + account) and rejects invalid/negative values', () => {
    assert.equal(computeCashCounted('12500.50', '30000.25'), 42500.75);
    assert.equal(computeCashCounted('0', '0'), 0);
    assert.equal(computeCashCounted('5000', ''), 5000);
    assert.equal(computeCashCounted('', ''), null);
    assert.equal(computeCashCounted('-10', '500'), null);
    assert.equal(formatClosingTimeLabel('21:30:00'), '09:30 PM');
    assert.equal(formatClosingTimeLabel('00:05'), '12:05 AM');
  });

  it('validates new closing sheet reports strictly while allowing 0 values', () => {
    const validZeroValues = {
      report_date: '2026-12-10',
      closing_time: '21:15',
      first_invoice: 'INV-A1',
      last_invoice: 'INV-A2',
      daily_sales: '0',
      total_profit: '0',
      home_deliveries: '0',
      fuel_used: '0',
      daily_expense: '0',
      purchase: '0',
      credit_sales: '0',
      pending_cash: '0',
      cash_in_counter: '0',
      cash_in_account: '0',
      closing_person_name: 'Ahmed Khan',
      closing_person_initials: 'ak',
      notes: '',
    };

    const ok = validateClosingSheetForm(validZeroValues, { todayKarachiISO: '2026-12-11' });
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.errors, {});

    const payload = buildClosingSheetPayload(validZeroValues, { pharmacyId: 1 });
    assert.equal(payload.closing_person_initials, 'AK');
    assert.equal(payload.home_deliveries, 0);
    assert.equal(payload.closing_time, '21:15:00');
    assert.equal(payload.total_profit, '0.00');

    // Missing fields, negative numbers, non-integer deliveries, bad initials, future date
    const bad = validateClosingSheetForm(
      {
        ...validZeroValues,
        report_date: '2026-12-12',
        daily_sales: '-5',
        home_deliveries: '2.5',
        first_invoice: '   ',
        closing_person_initials: 'A12',
      },
      { todayKarachiISO: '2026-12-11' },
    );
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.report_date);
    assert.ok(bad.errors.daily_sales);
    assert.ok(bad.errors.home_deliveries);
    assert.ok(bad.errors.first_invoice);
    assert.ok(bad.errors.closing_person_initials);

    // Reject >6 letter initials
    const badLongInit = validateClosingSheetForm(
      { ...validZeroValues, closing_person_initials: 'ABCDEFG' },
      { todayKarachiISO: '2026-12-11' },
    );
    assert.equal(badLongInit.valid, false);
    assert.ok(badLongInit.errors.closing_person_initials);
  });

  it('supports editing legacy unfilled reports without closing fields, then enforces all once any is entered', () => {
    const legacyRep = {
      id: 9,
      report_date: '2026-11-20',
      daily_sales: '10000.00',
      daily_expense: '2000.00',
      notes: 'Legacy row',
    };
    assert.equal(isLegacyEmptyReport(legacyRep), true);

    const legacyState = formStateFromReport(legacyRep);
    const okLegacy = validateClosingSheetForm(legacyState, {
      isLegacyUnfilledEdit: true,
      todayKarachiISO: '2026-12-11',
    });
    assert.equal(okLegacy.valid, true);

    const partialUpgrade = validateClosingSheetForm(
      { ...legacyState, first_invoice: 'INV-1' },
      { isLegacyUnfilledEdit: true, todayKarachiISO: '2026-12-11' },
    );
    assert.equal(partialUpgrade.valid, false);
    assert.ok(partialUpgrade.errors.last_invoice);
    assert.ok(partialUpgrade.errors.total_profit);
    assert.ok(partialUpgrade.errors.closing_person_initials);
  });

  it('exports full CSV with UTF-8 BOM, quotes, unsubmitted rows, and latest balance dates', () => {
    const summary = {
      group: 'day',
      pharmacies: [
        { id: 1, name: 'Pharmacy "Gulberg"', location: 'F-7, Islamabad' },
        { id: 2, name: 'Pharmacy 2', location: '' },
      ],
      buckets: [
        {
          period: '2026-12-10',
          label: '2026-12-10',
          by_pharmacy: {
            '1': {
              submitted: true,
              sales: '50000.00',
              total_profit: '12000.00',
              home_deliveries: 7,
              fuel_used: '800.00',
              expense: '15000.00',
              purchase: '20000.00',
              credit_sales: '3000.00',
              net: '35000.00',
              pending_cash: '2500.00',
              cash_in_counter: '18000.00',
              cash_in_account: '22000.00',
              cash_counted: '40000.00',
              latest_balance_date: '2026-12-10',
            },
            '2': { submitted: false },
          },
          combined: {
            sales: '50000.00',
            total_profit: '12000.00',
            home_deliveries: 7,
            fuel_used: '800.00',
            expense: '15000.00',
            purchase: '20000.00',
            credit_sales: '3000.00',
            net: '35000.00',
            pending_cash: '2500.00',
            cash_in_counter: '18000.00',
            cash_in_account: '22000.00',
            cash_counted: '40000.00',
            latest_balance_date: '2026-12-10',
          },
        },
      ],
    };
    const dailyRows = [
      {
        pharmacy: 1,
        pharmacy_location: 'F-7, Islamabad',
        report_date: '2026-12-10',
        closing_time: '21:30:00',
        first_invoice: 'G-101',
        last_invoice: 'G-140',
        closing_person_name: 'Sana Tariq',
        closing_person_initials: 'ST',
        notes: 'All balanced, checked',
      },
    ];

    const csv = buildFullPharmacyCsv(summary, dailyRows);
    assert.ok(csv.startsWith('\uFEFFPeriod,'));
    assert.ok(csv.includes('"Pharmacy ""Gulberg"" Total Profit (PKR)"'));
    assert.ok(csv.includes('"F-7, Islamabad"'));
    assert.ok(csv.includes('G-101,G-140'));
    assert.ok(csv.includes('"All balanced, checked"'));
    assert.ok(csv.includes('Not submitted'));
  });
});
