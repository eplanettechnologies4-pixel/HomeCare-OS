import json
import datetime
from django.test import TestCase
from django.contrib.auth.models import User
from rest_framework_simplejwt.tokens import RefreshToken
from channels.testing import WebsocketCommunicator
from accounts.models import UserProfile, UserRole
from patients.models import Patient
from staff.models import StaffMember
from homecareOS.asgi import application


class WebSocketTrackingSecurityTests(TestCase):
    """
    Test suite for WebSocket tracking:
    - 101 Switching Protocols connection handshake with JWT auth
    - Staff/Admin joins 'tracking' group and can send location_update
    - Family users are restricted: cannot send location_update; only receive their patient's updates
    - Unauthenticated connections are rejected
    """

    def setUp(self):
        # 1. Staff user
        self.staff_user = User.objects.create_user(username='ws_staff', password='password123')
        self.staff_member = StaffMember.objects.create(
            user=self.staff_user,
            first_name='Nurse',
            last_name='Staff',
            employee_id='EMP-WS-001',
            hire_date=datetime.date(2020, 1, 1),
            role='nurse',
            status='available',
        )
        self.staff_token = str(RefreshToken.for_user(self.staff_user).access_token)

        # 2. Family user
        self.family_user = User.objects.create_user(username='ws_family', password='password123')
        UserProfile.objects.create(user=self.family_user, role=UserRole.PATIENT_FAMILY)
        self.patient = Patient.objects.create(
            mr_number='MR-WS-001',
            first_name='Charlie',
            last_name='Patient',
            date_of_birth=datetime.date(1975, 3, 3),
            gender='M',
            portal_user=self.family_user,
        )
        self.family_token = str(RefreshToken.for_user(self.family_user).access_token)

    async def test_unauthenticated_connection_rejected(self):
        communicator = WebsocketCommunicator(application, '/ws/tracking/')
        connected, _ = await communicator.connect()
        self.assertFalse(connected)
        await communicator.disconnect()

    async def test_staff_connection_and_location_update(self):
        communicator = WebsocketCommunicator(
            application,
            f'/ws/tracking/?token={self.staff_token}'
        )
        connected, subprotocol = await communicator.connect()
        self.assertTrue(connected)

        # Staff sends location_update
        await communicator.send_json_to({
            'type': 'location_update',
            'staff_id': self.staff_member.id,
            'lat': 24.8607,
            'lng': 67.0104,
            'eta_minutes': 10,
        })

        # Staff receives broadcasted location_update from tracking group
        response = await communicator.receive_json_from()
        self.assertEqual(response['type'], 'location_update')
        self.assertEqual(response['staff_id'], self.staff_member.id)
        self.assertEqual(response['lat'], 24.8607)
        self.assertEqual(response['lng'], 67.0104)

        await communicator.disconnect()

    async def test_family_user_cannot_send_location_update(self):
        communicator = WebsocketCommunicator(
            application,
            f'/ws/tracking/?token={self.family_token}'
        )
        connected, _ = await communicator.connect()
        self.assertTrue(connected)

        # Family user attempts to send location_update
        await communicator.send_json_to({
            'type': 'location_update',
            'staff_id': 999,
            'lat': 24.8607,
            'lng': 67.0104,
        })

        # Family receives permission denied error
        response = await communicator.receive_json_from()
        self.assertEqual(response['type'], 'error')
        self.assertIn('Permission denied', response['error'])

        await communicator.disconnect()

    async def test_expired_token_connection_rejected(self):
        token = RefreshToken.for_user(self.staff_user).access_token
        token.set_exp(lifetime=-datetime.timedelta(hours=2))
        expired_token = str(token)

        communicator = WebsocketCommunicator(
            application,
            f'/ws/tracking/?token={expired_token}'
        )
        connected, _ = await communicator.connect()
        self.assertFalse(connected)
        await communicator.disconnect()

    async def test_malformed_token_connection_rejected(self):
        malformed_token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.invalidpayload.invalidsignature'
        communicator = WebsocketCommunicator(
            application,
            f'/ws/tracking/?token={malformed_token}'
        )
        connected, _ = await communicator.connect()
        self.assertFalse(connected)
        await communicator.disconnect()

    async def test_colleague_nurse_isolated_from_other_staff_updates_and_admin_sees_all(self):
        from asgiref.sync import sync_to_async
        other_u = await sync_to_async(User.objects.create_user)(username='ws_nurse2', password='password123')
        other_s = await sync_to_async(StaffMember.objects.create)(
            user=other_u, first_name='Colleague', last_name='RN',
            employee_id='EMP-WS-002', hire_date=datetime.date(2020, 1, 1), role='nurse',
        )
        other_token = str(RefreshToken.for_user(other_u).access_token)

        admin_u = await sync_to_async(User.objects.create_superuser)(username='ws_admin', email='wsa@t.com', password='password123')
        admin_token = str(RefreshToken.for_user(admin_u).access_token)

        c1 = WebsocketCommunicator(application, f'/ws/tracking/?token={self.staff_token}')
        c2 = WebsocketCommunicator(application, f'/ws/tracking/?token={other_token}')
        c_adm = WebsocketCommunicator(application, f'/ws/tracking/?token={admin_token}')

        ok1, _ = await c1.connect()
        ok2, _ = await c2.connect()
        ok_adm, _ = await c_adm.connect()
        self.assertTrue(ok1 and ok2 and ok_adm)

        # c1 sends her own location update
        await c1.send_json_to({
            'type': 'location_update',
            'staff_id': self.staff_member.id,
            'lat': 33.71,
            'lng': 73.05,
        })

        # c1 and admin receive it
        msg_self = await c1.receive_json_from()
        self.assertEqual(msg_self['staff_id'], self.staff_member.id)
        msg_adm = await c_adm.receive_json_from()
        self.assertEqual(msg_adm['staff_id'], self.staff_member.id)

        # Colleague nurse c2 MUST NOT receive c1's update
        self.assertTrue(await c2.receive_nothing(timeout=0.3))

        # Colleague nurse c2 CANNOT spoof c1's staff_id
        await c2.send_json_to({
            'type': 'location_update',
            'staff_id': self.staff_member.id,
            'lat': 33.99,
            'lng': 73.99,
        })
        err_msg = await c2.receive_json_from()
        self.assertEqual(err_msg['type'], 'error')
        self.assertIn('Permission denied', err_msg['error'])

        await c1.disconnect()
        await c2.disconnect()
        await c_adm.disconnect()

    async def test_blocked_and_trainee_roles_rejected_on_ws(self):
        from asgiref.sync import sync_to_async
        for idx, (r, stg) in enumerate([('accountant', 'active'), ('nurse', 'trainee'), ('delivery_rider', 'active')]):
            u = await sync_to_async(User.objects.create_user)(username=f'ws_blk_{idx}', password='password123')
            await sync_to_async(StaffMember.objects.create)(
                user=u, first_name='Blk', last_name=str(idx),
                employee_id=f'EMP-WS-BLK-{idx}', hire_date=datetime.date(2020, 1, 1),
                role=r, lifecycle_stage=stg,
            )
            tok = str(RefreshToken.for_user(u).access_token)
            comm = WebsocketCommunicator(application, f'/ws/tracking/?token={tok}')
            ok, _ = await comm.connect()
            self.assertFalse(ok, f'Expected WS close 4003 for {r}/{stg}')
            await comm.disconnect()
