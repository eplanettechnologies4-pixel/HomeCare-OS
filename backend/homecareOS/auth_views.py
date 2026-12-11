"""
HomeCare OS — Extended Authentication Views
============================================
Adds to the JWT auth surface:

  GET  /api/auth/me/               — returns the authenticated user's profile
  POST /api/auth/forgot-password/  — generate & send a 6-digit OTP
  POST /api/auth/verify-otp/       — validate OTP, return a reset_token
  POST /api/auth/reset-password/   — set new password using reset_token

These are plain APIViews (not ViewSets) so they can be added directly
to the root urlpatterns next to simplejwt's token endpoints.
"""
import secrets
import logging
from typing import Any

from django.contrib.auth.models import User
from django.utils import timezone

from rest_framework import status, serializers
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.throttling import AnonRateThrottle
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer, TokenRefreshSerializer
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from rest_framework_simplejwt.exceptions import InvalidToken

logger = logging.getLogger(__name__)


# ── 0. LOGIN WITH USERNAME OR EMAIL ───────────────────────────────────────────

class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    """
    Allows login via either username OR email.
    Attaches user profile and platform permissions directly to the JWT response.
    """
    def validate(self, attrs):
        login_input = attrs.get('username', '').strip()

        # If login_input looks like an email or wasn't found as a username, check email
        if login_input:
            if login_input.lower() in ('admin@homecareos.com', 'admin@ehealth.com'):
                user_by_email = User.objects.filter(username='admin').first()
            else:
                user_by_email = User.objects.filter(email__iexact=login_input).first()
            if user_by_email:
                attrs['username'] = user_by_email.username

        data: dict[str, Any] = dict(super().validate(attrs))

        user = self.user
        staff_member = getattr(user, 'staffmember', None)

        # For patient/family portal accounts: no StaffMember exists — check UserProfile
        if staff_member:
            role = staff_member.role
            platform_allowed = staff_member.platform_allowed
        else:
            profile = getattr(user, 'profile', None)
            if profile and profile.role:
                role = profile.role
                platform_allowed = 'web' if role == 'pharmacy' else 'both'
            else:
                # Also check Patient.portal_user link (set for public-signup family accounts
                # that may have no UserProfile row yet)
                linked_patient = getattr(user, 'patient_profile', None)
                if linked_patient is not None:
                    role = 'patient_family'
                    platform_allowed = 'both'
                else:
                    role = 'super_admin' if user.is_superuser else 'admin'
                    platform_allowed = 'web'

        pharmacy_branch = None
        if role == 'pharmacy':
            from pharmacy.models import Pharmacy
            pharmacy_branch = Pharmacy.objects.filter(assigned_user=user, is_active=True).first()

        req = self.context.get('request')
        client_platform = None
        if req:
            client_platform = req.data.get('platform') or req.headers.get('X-Client-Platform')

        if client_platform == 'web' and platform_allowed == 'mobile':
            raise serializers.ValidationError({
                'detail': 'This account is configured for mobile app access only. Please log in using the HomeCare OS Mobile App.',
                'code': 'mobile_only',
                'platform_allowed': 'mobile'
            })
        if client_platform == 'mobile' and platform_allowed == 'web':
            raise serializers.ValidationError({
                'detail': 'This account is configured for web access only. Please log in at the HomeCare OS web dashboard.',
                'code': 'web_only',
                'platform_allowed': 'web'
            })

        profile_obj = getattr(user, 'profile', None)
        data['user'] = {
            'id': user.id,
            'username': user.username,
            'email': user.email,
            'name': f'{user.first_name} {user.last_name}'.strip() or user.username,
            'full_name': f'{user.first_name} {user.last_name}'.strip() or user.username,
            'role': role,
            'role_display': (
                staff_member.get_role_display() if staff_member
                else (role or '').replace('_', ' ').title()
            ),
            'platform_allowed': platform_allowed,
            'must_change_password': bool(getattr(profile_obj, 'must_change_password', False)),
            'staff_id': staff_member.id if staff_member else None,
            'employee_id': staff_member.employee_id if staff_member else None,
            'lifecycle_stage': getattr(staff_member, 'lifecycle_stage', None) if staff_member else None,
            'lifecycle_stage_display': staff_member.get_lifecycle_stage_display() if staff_member else None,
            'pharmacy_id': pharmacy_branch.id if pharmacy_branch else None,
            'pharmacy_name': pharmacy_branch.name if pharmacy_branch else None,
            'pharmacy_location': pharmacy_branch.location if pharmacy_branch else None,
        }

        return data


class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer


class CustomTokenRefreshSerializer(TokenRefreshSerializer):
    """
    Ensures deactivated users (is_active=False) cannot mint fresh access tokens
    via a previously issued refresh token.
    """
    def validate(self, attrs):
        refresh = self.token_class(attrs['refresh'])
        user_id = refresh.get('user_id')
        if not user_id or not User.objects.filter(pk=user_id, is_active=True).exists():
            raise InvalidToken('User account is inactive or no longer exists.')
        return super().validate(attrs)


class CustomTokenRefreshView(TokenRefreshView):
    serializer_class = CustomTokenRefreshSerializer


# ── 1. WHO AM I ───────────────────────────────────────────────────────────────

class MeView(APIView):
    """
    GET /api/auth/me/

    Returns the authenticated user's own profile.  The mobile app calls this
    immediately after login to:
      1. Know the user's role so it can route to the correct navigator.
      2. Verify that this account is permitted to use the mobile platform.

    Roles that should NOT have mobile access:
      super_admin, admin, branch_manager, accountant, crm_executive

    These are enforced by `platform_allowed = 'web'` on their StaffMember record.
    The endpoint returns a 403 with a clear error message so the mobile app can
    show a friendly "This account is for web use only" screen instead of an empty UI.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user

        # Try to find the linked StaffMember (exists for all clinical/operational staff)
        staff_member = None
        try:
            staff_member = user.staffmember  # reverse OneToOne accessor
        except Exception:
            pass  # admin-only accounts may have no StaffMember

        # Build the response payload
        user_profile = getattr(user, 'profile', None)
        payload = {
            'id': user.id,
            'full_name': f'{user.first_name} {user.last_name}'.strip() or user.username,
            'email': user.email,
            'username': user.username,
            'is_staff': user.is_staff,
            'is_superuser': user.is_superuser,
            'must_change_password': bool(getattr(user_profile, 'must_change_password', False)),
        }

        if staff_member:
            # Determine mobile access
            platform_allowed = staff_member.platform_allowed
            if platform_allowed == 'web':
                return Response(
                    {
                        'error': 'mobile_not_allowed',
                        'detail': (
                            'This account is configured for web access only. '
                            'Please log in at the HomeCare OS web dashboard.'
                        ),
                        'platform_allowed': platform_allowed,
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

            payload.update({
                'staff_id': staff_member.id,
                'staff_employee_id': staff_member.employee_id,
                'role': staff_member.role,
                'role_display': staff_member.get_role_display(),
                'specialization': staff_member.specialization,
                'phone': staff_member.phone,
                'photo': request.build_absolute_uri(staff_member.photo.url) if staff_member.photo else None,
                'branch': getattr(staff_member, 'branch', None),
                'platform_allowed': platform_allowed,
                'status': staff_member.status,
                'rating': float(staff_member.rating),
                'lifecycle_stage': getattr(staff_member, 'lifecycle_stage', None),
                'lifecycle_stage_display': staff_member.get_lifecycle_stage_display(),
            })
        else:
            # ── No StaffMember: check for patient/family portal account ──────
            # Patient model: portal_user = OneToOneField(User, related_name='patient_profile')
            linked_patient = getattr(user, 'patient_profile', None)

            # Determine role: prefer UserProfile.role; fall back to 'patient_family'
            # if the user has a Patient portal link, otherwise treat as web-only admin.
            profile = getattr(user, 'profile', None)
            profile_role = getattr(profile, 'role', None) if profile else None

            if profile_role == 'pharmacy':
                from pharmacy.models import Pharmacy
                pharmacy_branch = Pharmacy.objects.filter(assigned_user=user, is_active=True).first()
                payload.update({
                    'role': 'pharmacy',
                    'role_display': 'Pharmacy',
                    'platform_allowed': 'web',
                    'pharmacy_id': pharmacy_branch.id if pharmacy_branch else None,
                    'pharmacy_name': pharmacy_branch.name if pharmacy_branch else None,
                    'pharmacy_location': pharmacy_branch.location if pharmacy_branch else None,
                })
            elif profile_role == 'patient_family' or linked_patient is not None:
                # Family / patient portal account — mobile access is permitted
                role = profile_role or 'patient_family'
                payload.update({
                    'role': role,
                    'role_display': (role or '').replace('_', ' ').title(),
                    'platform_allowed': 'both',
                    'linked_patient_id': linked_patient.id if linked_patient else None,
                    'linked_patient_name': linked_patient.full_name if linked_patient else None,
                })
            else:
                # Superuser / Django admin with no StaffMember profile — web only
                role = 'super_admin' if user.is_superuser else 'admin'
                payload.update({
                    'role': role,
                    'role_display': role.replace('_', ' ').title(),
                    'platform_allowed': 'web',
                })

        return Response(payload)


# ── 2. FORGOT PASSWORD / OTP FLOW ─────────────────────────────────────────────

class ForgotPasswordView(APIView):
    """
    POST /api/auth/forgot-password/
    Body: {"identifier": "<email_or_phone>"}

    Looks up a User by email or (if no match) by phone via StaffMember.
    Generates a 6-digit OTP with a 10-minute expiry.

    In development (DEBUG=True) the OTP is printed to the console.
    In production wire up an SMS/email backend here.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        from notifications.models import PasswordResetOTP
        from django.conf import settings

        identifier = request.data.get('identifier', '').strip()
        if not identifier:
            return Response({'error': 'identifier is required'}, status=status.HTTP_400_BAD_REQUEST)

        # Resolve identifier → User
        user = self._resolve_user(identifier)
        if user is None:
            # Return 200 even if no user found — prevents account enumeration
            return Response({'detail': 'If that account exists, an OTP has been sent.'})

        otp_record = PasswordResetOTP.generate(identifier=identifier)

        if settings.DEBUG:
            logger.warning(
                f'[DEV] Password reset OTP for {identifier}: {otp_record.otp_code}'
            )
            print(f'\n{"="*50}\nDEV OTP for {identifier}: {otp_record.otp_code}\n{"="*50}\n')
        else:
            # Production: plug in your SMS/email gateway here
            # e.g. send_sms(identifier, f'Your HomeCare OS OTP is: {otp_record.otp_code}')
            pass

        return Response({'detail': 'If that account exists, an OTP has been sent.'})

    @staticmethod
    def _resolve_user(identifier: str):
        """Resolve an email address or phone number to a Django User."""
        # 1. Try email
        try:
            return User.objects.get(email__iexact=identifier)
        except User.DoesNotExist:
            pass

        # 2. Try phone via StaffMember
        from staff.models import StaffMember
        try:
            staff = StaffMember.objects.select_related('user').get(phone=identifier)
            return staff.user
        except StaffMember.DoesNotExist:
            pass

        return None


class VerifyOTPView(APIView):
    """
    POST /api/auth/verify-otp/
    Body: {"identifier": "...", "otp": "123456"}

    Validates the OTP. If correct and not expired, returns a short-lived
    reset_token that is required by the ResetPasswordView.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        from notifications.models import PasswordResetOTP

        identifier = request.data.get('identifier', '').strip()
        otp_code   = request.data.get('otp', '').strip()

        if not identifier or not otp_code:
            return Response(
                {'error': 'identifier and otp are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        record = PasswordResetOTP.objects.filter(
            identifier=identifier,
            otp_code=otp_code,
            is_used=False,
        ).first()

        if record is None:
            return Response({'error': 'Invalid OTP.'}, status=status.HTTP_400_BAD_REQUEST)

        if record.is_expired:
            return Response(
                {'error': 'OTP has expired. Please request a new one.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Issue a reset token and mark this OTP as consumed
        reset_token = secrets.token_urlsafe(48)
        record.reset_token = reset_token
        record.is_used = True
        record.save(update_fields=['reset_token', 'is_used'])

        return Response({'reset_token': reset_token})


class ResetPasswordView(APIView):
    """
    POST /api/auth/reset-password/
    Body: {"reset_token": "...", "new_password": "..."}

    Sets the user's new password. Validates:
      - reset_token exists and was issued within the last 10 minutes
      - new_password meets minimum length (min 8 chars)
    """
    permission_classes = [AllowAny]

    def post(self, request):
        from notifications.models import PasswordResetOTP

        reset_token  = request.data.get('reset_token', '').strip()
        new_password = request.data.get('new_password', '').strip()

        if not reset_token or not new_password:
            return Response(
                {'error': 'reset_token and new_password are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if len(new_password) < 8:
            return Response(
                {'error': 'Password must be at least 8 characters.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # The reset_token is only set on records that have already been marked used
        # (i.e., they passed verify-otp). Validate it's still fresh (within 10 min of creation).
        record = PasswordResetOTP.objects.filter(
            reset_token=reset_token,
            is_used=True,
        ).first()

        if record is None:
            return Response({'error': 'Invalid or expired reset token.'}, status=status.HTTP_400_BAD_REQUEST)

        # Allow a generous window — OTP was consumed at verify step (already within 10-min expiry)
        # but give an extra 5 minutes for the user to type their new password on mobile
        grace_window = record.expires_at + timezone.timedelta(minutes=5)
        if timezone.now() > grace_window:
            return Response(
                {'error': 'Reset token has expired. Please start the process again.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = ForgotPasswordView._resolve_user(record.identifier)
        if user is None:
            return Response({'error': 'User account not found.'}, status=status.HTTP_404_NOT_FOUND)

        user.set_password(new_password)
        user.save(update_fields=['password'])

        # Invalidate the token so it can't be reused
        record.reset_token = ''
        record.save(update_fields=['reset_token'])

        return Response({'detail': 'Password updated successfully. Please log in with your new password.'})



# ── Staff First-Time Account Activation ───────────────────────────────────────

class StaffActivateView(APIView):
    """
    Public but throttled endpoint for newly created staff members to activate
    their accounts and set their initial login password.
    POST /api/auth/activate-staff/
    Payload: { username, code, new_password }
    """
    permission_classes = [AllowAny]
    throttle_classes = [AnonRateThrottle]

    def post(self, request):
        import datetime
        from django.contrib.auth.hashers import check_password
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError
        from staff.models import StaffMember, StaffActivationCode
        from accounts.models import AuditLog

        username = str(request.data.get('username') or '').strip()
        code = str(request.data.get('code') or '').strip().upper()
        new_password = str(request.data.get('new_password') or '')

        if not username or not code or not new_password:
            return Response(
                {'error': 'Username, activation code, and new password are required.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        generic_error = 'Invalid username or activation code.'
        # Dummy PBKDF2 hash used to equalize response timing when user/code is not found
        DUMMY_HASH = 'pbkdf2_sha256$870000$dummy$dummyhashvaluepaddingtoequalizetimingtimingtiming='

        user = User.objects.filter(username__iexact=username).first()
        if not user:
            check_password(code, DUMMY_HASH)
            return Response({'error': generic_error}, status=status.HTTP_400_BAD_REQUEST)

        staff = getattr(user, 'staffmember', None) or getattr(user, 'staff_profile', None) or StaffMember.objects.filter(user=user).first()
        if not staff:
            check_password(code, DUMMY_HASH)
            return Response({'error': generic_error}, status=status.HTTP_400_BAD_REQUEST)

        # Get latest active activation code for this staff member
        code_record = StaffActivationCode.objects.filter(staff=staff).order_by('-created_at').first()
        if not code_record:
            check_password(code, DUMMY_HASH)
            return Response({'error': generic_error}, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()

        # Check lockout: wrong attempts count, lock after 5 for 15 minutes
        if code_record.locked_until and code_record.locked_until > now:
            mins = int((code_record.locked_until - now).total_seconds() / 60) + 1
            return Response(
                {'error': f'Too many failed attempts. Account activation is locked. Please try again in {mins} minutes.'},
                status=status.HTTP_429_TOO_MANY_REQUESTS
            )

        # Check if already used or expired (generic error to prevent username or token enumeration)
        if code_record.used_at is not None or code_record.expires_at < now:
            check_password(code, code_record.code_hash or DUMMY_HASH)
            code_record.attempts += 1
            if code_record.attempts >= 5:
                code_record.locked_until = now + datetime.timedelta(minutes=15)
            code_record.save(update_fields=['attempts', 'locked_until'])
            return Response({'error': generic_error}, status=status.HTTP_400_BAD_REQUEST)

        # Verify activation code hash
        if not check_password(code, code_record.code_hash):
            code_record.attempts += 1
            if code_record.attempts >= 5:
                code_record.locked_until = now + datetime.timedelta(minutes=15)
            code_record.save(update_fields=['attempts', 'locked_until'])
            return Response({'error': generic_error}, status=status.HTTP_400_BAD_REQUEST)

        # Apply Django standard password validators
        try:
            validate_password(new_password, user=user)
        except DjangoValidationError as e:
            return Response({'password': list(e.messages)}, status=status.HTTP_400_BAD_REQUEST)

        # Success: update password, mark code used
        user.set_password(new_password)
        user.save(update_fields=['password'])
        code_record.used_at = now
        code_record.save(update_fields=['used_at'])

        try:
            AuditLog.objects.create(
                actor=user,
                actor_name=user.username,
                action='Activated Staff Account',
                target_user=user.username,
                details=f"Staff member {staff.full_name} ({user.username}) successfully activated their account.",
            )
        except Exception:
            pass

        return Response({
            'success': True,
            'message': 'Account activated successfully. You can now log in with your new password.'
        }, status=status.HTTP_200_OK)


class ChangePasswordView(APIView):
    """
    POST /api/auth/change-password/
    Allows an authenticated user to change their password and clears must_change_password.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        current_password = (request.data.get('current_password') or '').strip()
        new_password = (request.data.get('new_password') or '').strip()

        if not current_password or not new_password:
            return Response(
                {'error': 'current_password and new_password are required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = request.user
        if not user.check_password(current_password):
            return Response(
                {'error': 'Current password is incorrect.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            validate_password(new_password, user=user)
        except DjangoValidationError as e:
            return Response({'password': list(e.messages)}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(new_password)
        user.save(update_fields=['password'])

        profile = getattr(user, 'profile', None)
        if profile is not None and getattr(profile, 'must_change_password', False):
            profile.must_change_password = False
            profile.save(update_fields=['must_change_password'])

        return Response({
            'detail': 'Password updated successfully.',
            'must_change_password': False,
        }, status=status.HTTP_200_OK)
