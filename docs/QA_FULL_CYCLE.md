# Full-Cycle Live Browser QA Checklist

> [!IMPORTANT]
> **Permanent Records Warning:** HomeCare OS prohibits physical deletion of clinical records, patients, and staff with history. During live QA, **ONLY use clearly named `TEST` records** (for example: `TEST Nurse QA`, `TEST Patient QA`, `TEST Family QA`). **Never use real patient names or real passwords.**

---

## Operator Switch: `PATIENT_FILE_PIN_REQUIRED`

The Duty PIN lock enforcement is controlled by the backend setting `PATIENT_FILE_PIN_REQUIRED` (`backend/homecareOS/settings.py`, default `False`).

- **Turn PIN Lock ON:**
  1. Set `PATIENT_FILE_PIN_REQUIRED=True` in `backend/.env` (or the backend service environment variables).
  2. Restart the backend ASGI/WSGI server process so Django reloads `settings.py`.
- **Turn PIN Lock OFF:**
  1. Set `PATIENT_FILE_PIN_REQUIRED=False` in `backend/.env` (or environment variables).
  2. Restart the backend server process.

Steps tagged **`[PIN=True]`** require `PATIENT_FILE_PIN_REQUIRED=True` to verify lock/PIN enforcement. Run the full 15-step cycle with the switch **OFF** first, then repeat with the switch **ON**.

---

## Generic Test Accounts Needed

Use your staging/live test accounts (credentials entered privately — **never store passwords in docs or screenshots**):
- **`admin`** (or **`super_admin`** for requirement waivers and checking both admin roles)
- **`doctor`** (assigned to the test patient for clinical orders/verification)
- **`nurse`** (newly created during Step 1 below)
- **`family`** (created for the test patient during Step 3 below)

---

## 15-Step Browser QA Checklist

### 1. New Nurse Account & Activation
- **Where to click:** Log in as `admin` -> open **Staff** -> click **Add Staff Member** -> enter `TEST Nurse QA`, role `Nurse`, phone/email -> submit -> copy the generated **username** and **one-time activation code**. Open `/activate` in a private/incognito window -> test a wrong code first -> enter the real activation code and set a new password -> click **Activate Account & Set Password** -> log in as the new `nurse`.
- **What you should see:**
  - Newly created nurse starts in lifecycle stage **`Trainee`** with an 8-character activation code shown once.
  - Entering a wrong code shows the generic error `Invalid username or activation code.`.
  - After activation and login, the nurse lands on **Nurses Portal**, sees zero patients in **My Patients**, cannot record vitals (`403` / blocked), and cannot be scheduled on a duty in **Schedule Duty** while still a Trainee.
- **What a failure looks like:** Activation reveals whether a username exists, Trainee sees other patients, Trainee can write clinical notes/vitals, or Trainee can be scheduled on a duty.

### 2. Staff Lifecycle (`Trainee -> Probation -> Active`)
- **Where to click:** Log in as `admin` -> open **Staff** -> click **Onboarding & Docs** on `TEST Nurse QA` -> try clicking **Advance Stage** immediately (must be refused) -> upload valid test PDF/image files (2 files for Guardian ID; expiry date on Police Verification and Blood Tests) -> click **Verify** on 8 trainee items. Log in as `super_admin` -> click **Waive** on Experience Letter with a reason -> click **Advance Stage** to **Probation**. Under Probation, record all 3 assessments (training completion, exam clearance `Pass`, competency check `Passed`) and 2 feedbacks (management + patient/family) -> click **Advance Stage** to **Active**.
- **What you should see:**
  - Advancing with incomplete items fails with a list of `missing_requirements`.
  - `admin` cannot see/use **Waive** (`403`); `super_admin` waiver succeeds with a written reason.
  - Stage transitions (`Trainee -> Probation -> Active`) appear in the stage history timeline.
- **What a failure looks like:** Stage advances with missing requirements, admin is able to waive without `super_admin`, or no stage history event is recorded.

### 3. New Patient Intake & Family Portal Account
- **Where to click:** Log in as `admin` -> open **Patients** -> click **Add Patient (A)** -> fill in `TEST Patient QA` details, location/GPS coordinates, diagnosis, and keep **Patient Portal Login Account** enabled (`family` test username) -> submit (creating patient + initial `pending` booking + `patient_family` portal account). Verify as `nurse` in another browser/incognito window by opening **Patient File**.
- **What you should see:**
  - `TEST Patient QA` appears in Admin **Patients** list with a portal badge and a `Pending` booking.
  - Logged in as the unassigned `nurse`, **Patient File** shows `"No patients assigned right now. Your admin assigns patients through your duty roster."` with **no red error banner** and no repeated `404` network requests.
- **What a failure looks like:** Unassigned `nurse` sees `TEST Patient QA`, sees a red error banner on **Patient File Directory**, or the network tab loops `404` requests.

### 4. Doctor Clinical Orders (TDS, PRN, STAT & Verification)
- **Where to click:** Log in as `admin` -> ensure `doctor` is assigned to `TEST Patient QA` (consultation booking). Log in as `doctor` -> open `TEST Patient QA` in **Patient File** *(if `[PIN=True]`, unlock with the doctor's Duty PIN first)* -> open **Medication chart** -> create three prescriptions: one **`TDS`**, one **`PRN`**, and one **`STAT`**.
- **What you should see:**
  - All three doctor-created orders immediately show **`Verified`** status with the doctor's signature line.
  - Unassigned/non-doctor roles cannot verify orders.
- **What a failure looks like:** Doctor prescriptions stay stuck in `pending_verification`, or `admin` can prescribe/verify medications.

### 5. Schedule Duty & Admin Duty PIN Reveal
- **Where to click:** Log in as `admin` -> open **Staff** (or **Patients**) -> click **Schedule Duty** -> select `TEST Nurse QA`, `TEST Patient QA`, today's date/shift window, **Supervisor** (`doctor`), **Buddy** (another active nurse), and **Driver** + **Driver Pickup Time** -> click **Confirm Schedule Duty**. Then inspect **Duty PIN** inside **Staff Profile** (click **Reveal** if not already copied from the confirmation modal).
- **What you should see:**
  - The existing `Pending` booking for `TEST Patient QA` is consumed (becomes `Assigned`; no duplicate pending booking created).
  - Notifications appear for the assigned nurse, supervisor, driver, and buddy only.
  - A 6-digit **Duty PIN** is generated; **list payloads never expose the raw PIN**, and clicking **Reveal** shows the PIN and logs `PIN Revealed` in the access log.
- **What a failure looks like:** A duplicate pending booking remains, notifications go to unrelated staff, raw PIN appears in list responses/roster, or revealing fails to create an access log entry.

### 6. Nurse Sees Duty in My Roster & My Patients
- **Where to click:** Log in as `nurse` -> view **Nurses Portal** (`My Roster`, `My Patients`, `Next Shift`). Also check an unrelated nurse and the `family` login.
- **What you should see:**
  - `My Roster` displays today's shift with live countdown, patient address/location link, supervisor, driver + pickup time, buddy, and next shift summary. **No Duty PIN is shown to the nurse.**
  - `My Patients` lists `TEST Patient QA`.
  - Unrelated nurses and `family` see zero duties/patients belonging to this nurse.
- **What a failure looks like:** Nurse does not see supervisor/driver/buddy/patient location, PIN leaks into nurse UI/API, or unrelated nurse/family sees the duty.

### 7. PIN Lock & 5-Attempt Lockout `[PIN=True]`
- **Where to click:** With `PATIENT_FILE_PIN_REQUIRED=True`, log in as `nurse` -> open **Patient File** for `TEST Patient QA` -> verify lists mask diagnosis as `Locked — Enter Duty PIN` -> enter a wrong 6-digit PIN once -> *(optional on a separate throwaway test duty: enter 5 wrong PINs)* -> enter the valid 6-digit **Duty PIN** and click **Unlock Patient File**. *(With `PATIENT_FILE_PIN_REQUIRED=False`, confirm the file opens directly with no PIN prompt.)*
- **What you should see:**
  - Locked clinical tiles return `403 patient_file_locked` and render the PIN entry screen.
  - Wrong PIN shows a generic invalid/expired error; 5 wrong attempts trigger a temporary lockout and an admin notification (`PIN locked out`).
  - Correct PIN unlocks the file and displays `"File unlocked until <time>"`.
- **What a failure looks like:** Clinical notes/vitals/diagnosis remain readable while locked, lockout does not notify admins, or valid PIN fails within the shift window.

### 8. Start Visit (Location Verification) & Live Tracking
- **Where to click:** Log in as `nurse` -> on `TEST Patient QA` in **Patient File** (or **Nurses Portal**), click **Start Visit** and **Allow** browser location (when inside patient radius). Check **Live Tracking** as `admin`, and verify `Live Tracking` visibility from another nurse / `family` account. Also test two visit-start variants on throwaway bookings: outside-radius coordinates and denying browser location.
- **What you should see:**
  - Check-in inside radius succeeds and marks the visit **`Verified`** (`In Progress`). Attempting a second Start Visit on the same active visit is rejected (`409`).
  - GPS pings/route are visible to `admin` in **Live Tracking** and hidden from `family` (`403`). *(Known backend behavior: verify whether colleague nurses are filtered out in `Live Tracking` — see E2E report finding on `/api/tracking/live-visits/` and `/api/tracking/staff/<id>/route/`.)*
  - Outside-radius and location-denied check-ins are allowed, clearly flagged (`Outside Area` / `Location Denied`), and not marked `Verified`.
- **What a failure looks like:** Double check-in creates two open visits, GPS denial blocks clinical care, or outside-radius check-in is falsely marked verified.

### 9. Vitals, Intake/Output & Entered-in-Error
- **Where to click:** As `nurse` -> open **Vitals & Intake / Output** -> record one normal vital + fluid intake/output entry -> record one abnormal vital (e.g. BP `210/120`, SpO2 `86`) -> open Vitals history -> click **Mark Entered in Error** on the abnormal entry with a written reason -> inspect **Patient File** recent vitals and **My Patients** alert tier.
- **What you should see:**
  - Both entries appear in history with active-visit highlighting (`During Visit`).
  - The abnormal entry triggers a `Critical` alert tier before correction.
  - Marking Entered in Error removes it from summary charts and alert tiers, retains it struck through with the reason in the full history, and no Delete button exists (`405` if called via API).
- **What a failure looks like:** Erroneous reading still drives a critical alert tier, record disappears completely, or physical deletion is allowed.

### 10. Paper MAR Sheet & Medication Administration
- **Where to click:** As `nurse` -> open **Medication chart** -> click **Open MAR Sheet** -> check the 7-day grid -> inspect **TDS** (3 time rows: `06:00`, `14:00`, `22:00`), **PRN** (4 rows), **STAT** (1 row) -> click **Administer & Sign** on an open TDS slot -> check late coloring on a past unadministered slot beyond `MAR_LATE_MINUTES` -> administer a PRN slot with a reason -> confirm transcribed/pending orders are blocked until `doctor` verifies them -> test allergy conflict with a recorded patient allergy.
- **What you should see:**
  - TDS = 3 rows, PRN = 4 blank rows, STAT = 1 row across 7 day columns.
  - Administered cell renders nurse initials, administration time, dose given, and green `Given` state.
  - Missed slots past `MAR_LATE_MINUTES` (default 60 min) display `Late`; pending/unverified orders and allergy conflicts are blocked. *(Note known backend gap: PRN reason requirement is not yet enforced server-side when omitted — always enter a PRN reason in UI QA and see E2E report.)*
- **What a failure looks like:** Wrong row count per frequency, unverified order can be administered, duplicate slot administration succeeds, or allergy conflict does not block without override.

### 11. Nurses' Notes (Morning Shift, Event Note & Immutability)
- **Where to click:** As `nurse` -> open **Nurses' notes** -> add one routine note with Shift = `Morning` and one **Event Note** -> wait past the 15-minute edit window (`CLINICAL_RECORD_EDIT_WINDOW_MINUTES`) and attempt an edit -> correct an erroneous note via **Mark Entered in Error** with a reason.
- **What you should see:**
  - Morning and Event notes save with server timestamps and author role.
  - After 15 minutes, editing is refused; corrections are only possible via **Mark Entered in Error** (with struck-through display and reason).
- **What a failure looks like:** Silent overwrite succeeds after 15 minutes or a note can be deleted.

### 12. Clinical Documents & Protected Patient Photo
- **Where to click:** As `nurse` (unlocked `[PIN=True]`) -> upload a clinical PDF document for `TEST Patient QA` -> open/download it via its signed download link -> copy the direct `/api/documents/<id>/download/` (without `?dl=`) or direct `/media/patient_photos/...` URL (without `?sig=`) and open it in an **unauthenticated incognito tab** and in an **unrelated nurse tab**. Upload a photo for `TEST Patient QA` as `admin`.
- **What you should see:**
  - Nurse upload and signed download succeed when assigned & unlocked.
  - Unauthenticated requests (`401`) and unrelated-user requests (`403`/`404`) are refused for both documents and `/media/patient_photos/...`.
- **What a failure looks like:** Unauthenticated incognito window downloads the PDF or opens `/media/patient_photos/...`, or another nurse downloads the file.

### 13. End Visit & Automatic File Re-Lock
- **Where to click:** As `nurse` -> click **End Visit** in the visit banner -> review the summary counts -> click **Confirm End Visit**. Check **Patient File** immediately afterward (`[PIN=True]`).
- **What you should see:**
  - Visit summary displays accurate non-erroneous counts (`Vitals`, `Medications`, `Notes`) and booking transitions to `Completed`.
  - Trying to end the same visit twice is rejected (`409`).
  - `[PIN=True]`: The nurse's unlock session ends immediately on **End Visit** (the file re-locks), while the Duty PIN stays valid until shift end + grace.
- **What a failure looks like:** Summary counts include entered-in-error entries, booking stays `In Progress`, or unlocked session stays open after End Visit when `PATIENT_FILE_PIN_REQUIRED=True`.

### 14. After Shift Window, Admin Visit Log & Access Log
- **Where to click:** After the shift end + grace period (`PATIENT_FILE_GRACE_MINUTES = 30`), check `TEST Patient QA` as `nurse` (`[PIN=True]` vs `[PIN=False]`). Log in as `admin` and `super_admin` -> open **Visit Log** and **Patient File** -> click **Access log** tile.
- **What you should see:**
  - `[PIN=True]`: Nurse sees `patient_file_locked` and re-unlocking with the old PIN returns `pin_expired`.
  - `[PIN=False]`: Nurse retains 7-day read access (`NURSE_PATIENT_ACCESS_DAYS_AFTER_VISIT = 7`) until 7 days after shift end.
  - `admin` and `super_admin` retain full access, see raw check-in/check-out coordinates and verification flags in **Visit Log**, and see `PIN Revealed`, `Unlocked`, and `Unlock Failed` events in **Access log**.
- **What a failure looks like:** Nurse keeps unlocked/PIN access past shift grace under `PIN=True`, non-admin sees raw GPS coordinates, or access events are missing.

### 15. Family Portal Scoping & Deactivate Nurse (Zero Deletion)
- **Where to click:** Log in as `family` -> confirm **Patient Portal** shows **only** `TEST Patient QA` (no other patients). Log in as `admin` -> open **Staff** -> click **Deactivate** on `TEST Nurse QA` -> try submitting without a reason (refused) -> enter a deactivation reason and confirm. Then try logging in as `TEST Nurse QA` again, and verify `TEST Patient QA` clinical records as `admin`.
- **What you should see:**
  - `family` sees only `TEST Patient QA`.
  - Deactivation requires a written reason, disables nurse login immediately, revokes active Duty PINs, and preserves 100% of clinical records, visits, and notes authored by the nurse.
- **What a failure looks like:** `family` sees another patient, deactivation deletes clinical records/visits, or deactivated nurse can still log in.

