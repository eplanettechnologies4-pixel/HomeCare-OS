# Live Server Procedure: Keep One Patient, Purge Dummy Patients

> [!CAUTION]
> This command permanently deletes all patients **except** the single patient specified by `--keep-patient-id`, along with their bookings, clinical records, uploaded files, and linked financial rows. **Only run `--confirm --i-have-a-backup` after taking verified backups.**

---

## 1. Take Full Backups First (Database + Media)

Back up both the database and uploaded file storage (`media/` and `private_media/`) before running any command:

```bash
# 1. Database backup (PostgreSQL example; for SQLite copy backend/db.sqlite3)
pg_dump -Fc "$DATABASE_URL" > "/var/backups/homecare_db_$(date +%F_%H%M%S).dump"

# 2. Media & Private Media backup
tar -czf "/var/backups/homecare_media_$(date +%F_%H%M%S).tar.gz" backend/media backend/private_media
```

Verify both backup files are non-empty before proceeding.

---

## 2. List Patients & Choose the ID to Keep

```bash
python backend/manage.py purge_patients_except --list
```

Review the masked names, IDs, created dates, and counts (`vitals`, `mar`, `notes`, `visits`, `docs`, `bookings`) and note the exact `<KEEP_ID>` to preserve.

Optional read-only inspection of the kept patient's filled vs empty clinical sections:

```bash
python backend/manage.py purge_patients_except --keep-patient-id <KEEP_ID> --inspect-keep
```

---

## 3. Run Mandatory Dry-Run & Review Output

Without `--confirm`, **zero** database rows or disk files are modified:

```bash
python backend/manage.py purge_patients_except --keep-patient-id <KEEP_ID>
```

Carefully review:
- **KEPT PATIENT** ID, masked name, and counts.
- **PER-MODEL ROWS TO DELETE** and **FINANCIAL ROWS** (`billing.Invoice`, `billing.InvoiceLineItem`, `billing.BillingPayment`, `accounts.Invoice`, `accounts.Payment`).
- **FILES ON DISK TO REMOVE** (under `media/`).
- **FAMILY PORTAL USERS TO DEACTIVATE** (orphaned `patient_family` accounts are deactivated, never deleted).
- **ROSTER ASSIGNMENTS THAT WOULD BECOME EMPTY** (reported only; real staff rosters are never auto-deleted).

---

## 4. Execute Confirmed Purge

Only after confirming the dry-run output and backups:

```bash
python backend/manage.py purge_patients_except --keep-patient-id <KEEP_ID> --confirm --i-have-a-backup
```

After completion:
1. Check the printed JSON audit log path (stored in `logs/purge_patients_<timestamp>_keep_<ID>.json` outside the web root).
2. Re-run `--list` and `--inspect-keep` to verify only `<KEEP_ID>` and its complete clinical file remain.
3. Log into the portal as admin and confirm staff accounts, roles, and remaining patient records are intact.

