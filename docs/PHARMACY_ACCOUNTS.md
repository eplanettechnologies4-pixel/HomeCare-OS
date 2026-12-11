# Pharmacy Accounts & Closing Sheet Setup

HomeCare OS seeds **two active physical pharmacy branches** (`Pharmacy 1` and `Pharmacy 2` via migration `pharmacy/0003_seed_pharmacies.py`). Each branch can have **at most one** dedicated login account (`Pharmacy.assigned_user`, `OneToOneField` with `UserRole.PHARMACY`).

---

## 1. Prerequisites & Branch Names / Locations

1. Apply database migrations first so the `pharmacy_pharmacy` and `pharmacy_pharmacydailyreport` tables include `location` and closing-sheet fields.
2. Administrators (`admin` or `super_admin`) can rename either pharmacy or set its **Location** directly in the web app:
   - Open **Pharmacy Reports** → click **Add / edit report** → select the pharmacy → click **Edit branch name / location** → enter Name and Location → **Save**.

---

## 2. Creating the Two Pharmacist Accounts (CLI Interactive Flow)

There is no bulk or default-password UI path for creating `pharmacy` login accounts. Accounts are created interactively via the Django management command **`create_pharmacy_account`** (`backend/pharmacy/management/commands/create_pharmacy_account.py`), which enforces:
- Linking the new user to **exactly one** active unlinked `Pharmacy` (`--pharmacy`).
- A unique username (`--username`).
- Interactive password entry via `getpass.getpass()` validated against Django's `AUTH_PASSWORD_VALIDATORS` (`validate_password`).
- Creating the user with `is_staff=False`, `is_superuser=False`, and `UserProfile(role='pharmacy', status='active')`.

Run the command **interactively** for each branch (type passwords only when prompted at the terminal — **never** pass a password on the command line or write any password into a script, file, or chat):

```powershell
# Branch 1
python backend/manage.py create_pharmacy_account --pharmacy "Pharmacy 1" --username <pharmacy1_username>

# Branch 2
python backend/manage.py create_pharmacy_account --pharmacy "Pharmacy 2" --username <pharmacy2_username>
```

You can also select a branch by its numeric ID (e.g., `--pharmacy 1` or `--pharmacy 2`) if it has already been renamed. If a branch already has a linked `assigned_user`, the command refuses with a clear error rather than overwriting it.

---

## 3. Security & Role Isolation Guarantees

- **Strict Branch Isolation:** When a `pharmacy` account logs in (`/api/auth/login/`, web-only), `pharmacy_id`, `pharmacy_name`, and `pharmacy_location` are resolved from `Pharmacy.objects.filter(assigned_user=user, is_active=True)`. Queries and writes to `/api/pharmacy/daily-reports/` are scoped strictly to that branch.
- **Edit Window:** A `pharmacy` user can submit or edit closing sheets **only for today and yesterday** in `Asia/Karachi`; older reports return `403 Forbidden`.
- **System-Wide Lockdown:** `install_pharmacy_role_guard` in `backend/homecareOS/permissions.py` restricts `role='pharmacy'` accounts strictly to auth endpoints (`/api/auth/login/`, `/api/auth/refresh/`, `/api/auth/me/`, `/api/auth/change-password/`, password reset OTP), health check, their own `/api/pharmacy/branches/`, and `/api/pharmacy/daily-reports/`. Every other API (`/api/pharmacy/report-summary/`, `/api/pharmacy/medicines/`, `/api/pharmacy/orders/`, `/api/patients/`, `/api/bookings/`, `/api/tracking/`, `/api/billing/`, `/api/staff/`, `/api/documents/`, `/api/dashboard/admin-overview/`, etc.) returns **`403 Forbidden`**.
- **Password Policy:** Never write real or default passwords in code, fixtures, tests, docs, or chat. If a pharmacist forgets their password, use the OTP reset endpoints or reset via Django's `changepassword` interactive prompt / `must_change_password` flow (`/api/auth/change-password/`).
