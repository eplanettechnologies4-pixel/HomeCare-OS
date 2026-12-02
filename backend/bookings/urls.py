from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    BookingViewSet,
    BookingServiceNotesView,
    BookingServiceNoteDetailBlockedView,
    BookingAdminCompleteOverrideView,
)

router = DefaultRouter()
router.register(r'', BookingViewSet, basename='booking')

urlpatterns = [
    path('public/', BookingViewSet.as_view({'post': 'public_booking'}), name='booking-public'),
    path('public-booking/', BookingViewSet.as_view({'post': 'public_booking'}), name='booking-public-alias'),
    path('<int:pk>/service-notes/', BookingServiceNotesView.as_view(), name='booking-service-notes'),
    path('<int:pk>/service-notes/<int:note_id>/', BookingServiceNoteDetailBlockedView.as_view(), name='booking-service-note-detail'),
    path('<int:pk>/admin-complete-override/', BookingAdminCompleteOverrideView.as_view(), name='booking-admin-complete-override'),
    path('', include(router.urls)),
]
