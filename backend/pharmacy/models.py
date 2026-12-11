from decimal import Decimal
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone


class MedicineCategory(models.TextChoices):
    ANALGESICS = 'analgesics', 'Analgesics & Pain Relief'
    ANTIBIOTICS = 'antibiotics', 'Antibiotics'
    CARDIAC = 'cardiac', 'Cardiovascular & Hypertension'
    DIABETES = 'diabetes', 'Diabetes Care'
    RESPIRATORY = 'respiratory', 'Respiratory & Inhalers'
    GASTRO = 'gastro', 'Gastrointestinal'
    VITAMINS = 'vitamins', 'Vitamins & Supplements'
    GENERAL = 'general', 'General Medicine'


class Medicine(models.Model):
    name = models.CharField(max_length=200, db_index=True)
    generic_name = models.CharField(max_length=200, blank=True, db_index=True)
    requires_prescription = models.BooleanField(default=False)
    unit_price = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    stock_quantity = models.IntegerField(default=0)
    category = models.CharField(max_length=50, choices=MedicineCategory.choices, default=MedicineCategory.GENERAL)
    dosage_form = models.CharField(max_length=100, blank=True, default='Tablet')  # Tablet, Syrup, Injection, etc.
    strength = models.CharField(max_length=100, blank=True)  # 500mg, 10ml, etc.
    manufacturer = models.CharField(max_length=200, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return f"{self.name} ({self.generic_name}) - PKR {self.unit_price}"


class MedicineOrderStatus(models.TextChoices):
    PENDING = 'pending', 'Pending Review'
    CONFIRMED = 'confirmed', 'Confirmed'
    OUT_FOR_DELIVERY = 'out_for_delivery', 'Out for Delivery'
    DELIVERED = 'delivered', 'Delivered'
    CANCELLED = 'cancelled', 'Cancelled'


class MedicinePaymentStatus(models.TextChoices):
    UNPAID = 'unpaid', 'Unpaid'
    PAID = 'paid', 'Paid'
    COD = 'cod', 'Cash on Delivery'


class MedicineOrder(models.Model):
    patient = models.ForeignKey(
        'patients.Patient', on_delete=models.CASCADE, related_name='medicine_orders'
    )
    prescription_file = models.FileField(
        upload_to='prescriptions/orders/%Y/%m/', null=True, blank=True
    )
    status = models.CharField(
        max_length=30,
        choices=MedicineOrderStatus.choices,
        default=MedicineOrderStatus.PENDING,
        db_index=True
    )
    delivery_address = models.TextField()
    delivery_staff = models.ForeignKey(
        'staff.StaffMember', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='medicine_deliveries'
    )
    total_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0.00)
    payment_status = models.CharField(
        max_length=20,
        choices=MedicinePaymentStatus.choices,
        default=MedicinePaymentStatus.UNPAID
    )
    
    # GPS Delivery Verification
    delivery_latitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    delivery_longitude = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    delivery_notes = models.TextField(blank=True)
    
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Order #{self.pk} - {self.patient.full_name} ({self.status})"

    def calculate_total(self):
        total = sum(item.quantity * item.price_at_order for item in self.items.all())
        self.total_amount = total
        self.save(update_fields=['total_amount'])
        return total

    @property
    def has_prescription_required_items(self):
        return self.items.filter(medicine__requires_prescription=True).exists()


class MedicineOrderItem(models.Model):
    order = models.ForeignKey(
        MedicineOrder, on_delete=models.CASCADE, related_name='items'
    )
    medicine = models.ForeignKey(
        Medicine, on_delete=models.PROTECT, related_name='order_items'
    )
    quantity = models.PositiveIntegerField(default=1)
    price_at_order = models.DecimalField(max_digits=10, decimal_places=2)

    def __str__(self):
        return f"{self.medicine.name} x {self.quantity} (@ {self.price_at_order})"

    def save(self, *args, **kwargs):
        if not self.price_at_order:
            self.price_at_order = self.medicine.unit_price
        super().save(*args, **kwargs)


class Pharmacy(models.Model):
    """Physical pharmacy location (seeded as Pharmacy 1 and Pharmacy 2, renameable by admin)."""
    name = models.CharField(max_length=120, unique=True)
    location = models.TextField(blank=True, null=True)
    assigned_user = models.OneToOneField(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pharmacy_branch',
        help_text='Single login account scoped strictly to this pharmacy branch.',
    )
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['id']
        verbose_name_plural = 'Pharmacies'

    def __str__(self):
        return self.name

    def delete(self, *args, **kwargs):
        raise ValidationError('Physical deletion of pharmacy records is prohibited.')


class PharmacyDailyReport(models.Model):
    """Manual daily income & expense summary per pharmacy (one row per pharmacy per Asia/Karachi date)."""
    pharmacy = models.ForeignKey(
        Pharmacy,
        on_delete=models.PROTECT,
        related_name='daily_reports',
    )
    report_date = models.DateField(db_index=True)
    daily_sales = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    daily_expense = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    first_invoice = models.CharField(max_length=64, null=True, blank=True)
    last_invoice = models.CharField(max_length=64, null=True, blank=True)
    total_profit = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    home_deliveries = models.PositiveIntegerField(null=True, blank=True)
    fuel_used = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    purchase = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    credit_sales = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    pending_cash = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    cash_in_counter = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    cash_in_account = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.00'))],
    )
    closing_time = models.TimeField(null=True, blank=True)
    closing_person_name = models.CharField(max_length=150, null=True, blank=True)
    closing_person_initials = models.CharField(max_length=10, null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    submitted_by = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='submitted_pharmacy_reports',
    )
    updated_by = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='updated_pharmacy_reports',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-report_date', 'pharmacy_id']
        constraints = [
            models.UniqueConstraint(
                fields=['pharmacy', 'report_date'],
                name='uniq_pharmacy_report_date',
            ),
        ]

    def __str__(self):
        return f"{self.pharmacy.name} — {self.report_date} (Sales {self.daily_sales} / Expense {self.daily_expense})"

    @property
    def net(self):
        return self.daily_sales - self.daily_expense

    @property
    def cash_counted(self):
        if self.cash_in_counter is None and self.cash_in_account is None:
            return None
        return (self.cash_in_counter or Decimal('0.00')) + (self.cash_in_account or Decimal('0.00'))

    def delete(self, *args, **kwargs):
        raise ValidationError('Physical deletion of pharmacy daily reports is prohibited.')


class PharmacyDailyReportAudit(models.Model):
    """Immutable edit/submission trail for PharmacyDailyReport."""
    report = models.ForeignKey(
        PharmacyDailyReport,
        on_delete=models.PROTECT,
        related_name='audit_logs',
    )
    action = models.CharField(max_length=20)
    actor = models.ForeignKey(
        'auth.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pharmacy_report_audits',
    )
    actor_name = models.CharField(max_length=150, blank=True, default='')
    previous_values = models.JSONField(null=True, blank=True)
    new_values = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']

    def __str__(self):
        return f"{self.action} on {self.report_id} by {self.actor_name}"

    def delete(self, *args, **kwargs):
        raise ValidationError('Physical deletion of pharmacy report audit logs is prohibited.')
