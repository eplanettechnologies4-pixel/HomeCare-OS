from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    MedicineViewSet,
    MedicineOrderViewSet,
    PharmacyViewSet,
    PharmacyDailyReportViewSet,
)
from .report_summary import PharmacyReportSummaryView

router = DefaultRouter()
router.register(r'medicines', MedicineViewSet, basename='medicine')
router.register(r'orders', MedicineOrderViewSet, basename='medicine-order')
router.register(r'branches', PharmacyViewSet, basename='pharmacy-branch')
router.register(r'daily-reports', PharmacyDailyReportViewSet, basename='pharmacy-daily-report')

urlpatterns = [
    path('report-summary/', PharmacyReportSummaryView.as_view(), name='pharmacy-report-summary'),
    path('', include(router.urls)),
]
