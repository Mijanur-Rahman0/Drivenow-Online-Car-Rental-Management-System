from rest_framework.authentication import TokenAuthentication
from rest_framework.exceptions import AuthenticationFailed


class ActiveTokenAuthentication(TokenAuthentication):
    """Reject tokens belonging to deactivated accounts even if a token still exists."""

    def authenticate_credentials(self, key):
        user, token = super().authenticate_credentials(key)
        if not user.is_active_account:
            raise AuthenticationFailed('Account is deactivated.')
        return user, token
