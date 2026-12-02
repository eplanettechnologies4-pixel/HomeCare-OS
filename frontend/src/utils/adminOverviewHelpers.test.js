import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getOverviewBoxTarget,
  isLongTermPatientRecord,
  isShortTermBookingRow,
  filterPatientsByCareTab,
  filterPatientFileDirectory,
  filterShortTermServiceRows,
  getCareTabCounts,
} from './adminOverviewHelpers.js';

describe('adminOverviewHelpers — clickable targets & care-type filtering', () => {
  it('maps every overview box and sub-period to the expected destination', () => {
    assert.deepEqual(getOverviewBoxTarget('admitted_patients'), {
      page: 'patients',
      patientsTab: 'LONG_TERM',
    });
    assert.deepEqual(getOverviewBoxTarget('short_term_and_visits'), {
      page: 'patients',
      patientsTab: 'SHORT_TERM',
      shortTermPeriod: 'all',
    });
    assert.deepEqual(getOverviewBoxTarget('short_term_and_visits', 'today'), {
      page: 'patients',
      patientsTab: 'SHORT_TERM',
      shortTermPeriod: 'today',
    });
    assert.deepEqual(getOverviewBoxTarget('short_term_and_visits', '7d'), {
      page: 'patients',
      patientsTab: 'SHORT_TERM',
      shortTermPeriod: '7d',
    });
    assert.deepEqual(getOverviewBoxTarget('short_term_and_visits', '30d'), {
      page: 'patients',
      patientsTab: 'SHORT_TERM',
      shortTermPeriod: '30d',
    });
    assert.deepEqual(getOverviewBoxTarget('pharmacy'), { page: 'pharmacy-reports' });
    assert.deepEqual(getOverviewBoxTarget('equipment_rentals'), {
      page: 'equipment',
      equipmentStatusFilter: 'currently_rented',
    });
    assert.deepEqual(getOverviewBoxTarget('revenue'), { page: 'billing' });
    assert.deepEqual(getOverviewBoxTarget('lab'), {
      page: 'lab-orders',
      labStatusFilter: 'pending_all',
    });
    assert.deepEqual(getOverviewBoxTarget('crm'), { page: 'crm' });
    assert.deepEqual(getOverviewBoxTarget('map'), { page: 'live-tracking' });
    assert.deepEqual(getOverviewBoxTarget('unknown'), { page: 'overview' });
  });

  it('classifies LONG_TERM patients vs SHORT_TERM bookings', () => {
    assert.equal(isLongTermPatientRecord({ id: 1, care_type: 'LONG_TERM' }), true);
    assert.equal(isLongTermPatientRecord({ id: 2, care_type: 'SHORT_TERM' }), false);
    assert.equal(isLongTermPatientRecord(null), false);

    assert.equal(isShortTermBookingRow({ id: 10, care_type: 'SHORT_TERM' }), true);
    assert.equal(isShortTermBookingRow({ id: 11, care_type: 'LONG_TERM' }), false);
    assert.equal(isShortTermBookingRow({ id: 12, service_type: 'nursing_short_term' }), true);
    assert.equal(isShortTermBookingRow({ id: 13, service_type: 'long_term', shift_frequency: 'monthly' }), false);
  });

  it('filters patients by care tab, search query, and Patient File directory', () => {
    const patients = [
      { id: 1, full_name: 'Amina Khan', mr_number: 'MR-001', primary_diagnosis: 'Stroke recovery', care_type: 'LONG_TERM' },
      { id: 2, full_name: 'Bilal Ahmed', mr_number: 'MR-002', primary_diagnosis: 'IV antibiotic', care_type: 'SHORT_TERM' },
      { id: 3, full_name: 'Zainab Ali', mr_number: 'MR-003', primary_diagnosis: 'Post-op care', care_type: 'LONG_TERM' },
    ];

    assert.deepEqual(filterPatientsByCareTab(patients, 'LONG_TERM').map((p) => p.id), [1, 3]);
    assert.deepEqual(filterPatientsByCareTab(patients, 'LONG_TERM', 'zainab').map((p) => p.id), [3]);
    assert.deepEqual(filterPatientsByCareTab(patients, 'SHORT_TERM').map((p) => p.id), [2]);
    assert.deepEqual(filterPatientFileDirectory(patients).map((p) => p.id), [1, 3]);
  });

  it('filters short-term service rows across periods, status, and search', () => {
    const fixedNow = new Date('2026-12-02T07:00:00Z'); // 12:00 PKT on 2026-12-02
    const bookings = [
      {
        id: 1,
        care_type: 'SHORT_TERM',
        status: 'completed',
        scheduled_time: '2026-12-02T05:00:00Z',
        patient_name: 'Today Completed Patient',
        service_type_display: 'IV Cannulation',
      },
      {
        id: 2,
        care_type: 'SHORT_TERM',
        status: 'pending',
        scheduled_time: '2026-11-28T05:00:00Z', // 4 days ago PKT
        patient_name: 'FiveDay Patient',
        service_type_display: 'Blood Draw',
      },
      {
        id: 3,
        care_type: 'SHORT_TERM',
        status: 'assigned',
        scheduled_time: '2026-11-15T05:00:00Z', // 17 days ago PKT
        patient_name: 'Month Patient',
        service_type_display: 'Physio Visit',
      },
      {
        id: 4,
        care_type: 'LONG_TERM',
        status: 'in_progress',
        scheduled_time: '2026-12-02T05:00:00Z',
        patient_name: 'Long Term Excluded',
      },
    ];

    assert.deepEqual(
      filterShortTermServiceRows(bookings, { period: 'today', status: 'all', now: fixedNow }).map((b) => b.id),
      [1],
    );
    assert.deepEqual(
      filterShortTermServiceRows(bookings, { period: '7d', status: 'all', now: fixedNow }).map((b) => b.id),
      [1, 2],
    );
    assert.deepEqual(
      filterShortTermServiceRows(bookings, { period: '30d', status: 'all', now: fixedNow }).map((b) => b.id),
      [1, 2, 3],
    );
    assert.deepEqual(
      filterShortTermServiceRows(bookings, { period: 'all', status: 'completed', now: fixedNow }).map((b) => b.id),
      [1],
    );
    assert.deepEqual(
      filterShortTermServiceRows(bookings, { period: 'all', search: 'blood', now: fixedNow }).map((b) => b.id),
      [2],
    );

    const counts = getCareTabCounts(
      [{ id: 1, care_type: 'LONG_TERM' }, { id: 2, care_type: 'SHORT_TERM' }],
      bookings,
    );
    assert.deepEqual(counts, { longTerm: 1, shortTerm: 3 });
  });
});
