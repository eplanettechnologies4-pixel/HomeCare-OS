from django.apps import AppConfig


class PharmacyConfig(AppConfig):
    name = "pharmacy"

    def ready(self):
        from homecareOS.permissions import install_pharmacy_role_guard
        install_pharmacy_role_guard()
