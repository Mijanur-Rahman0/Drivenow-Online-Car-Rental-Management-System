"""
serializers.py — Django REST Framework serializers
Converts model instances <-> JSON for every API endpoint.
"""

import os
from decimal import Decimal

from django.core.files.storage import default_storage
from rest_framework import serializers

from .models import UserProfile, Car, Booking, Payment, CarLocation


def _safe_decimal(value):
    """Convert bson.Decimal128 or any value to Python float safely."""
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(str(value))
    except (TypeError, ValueError):
        return 0.0


class SafeDecimalField(serializers.DecimalField):
    """Writable DecimalField that handles bson.Decimal128 and outputs a JSON float."""

    def to_representation(self, value):
        return _safe_decimal(value)


# ─────────────────────────────────────────────────────────────
# CAR LOCATION
# ─────────────────────────────────────────────────────────────
class CarLocationSerializer(serializers.ModelSerializer):
    car_id   = serializers.IntegerField(source='car.id', read_only=True)
    car_name = serializers.CharField(source='car.car_name', read_only=True)

    class Meta:
        model  = CarLocation
        fields = ['car_id', 'car_name', 'latitude', 'longitude', 'location_name', 'last_updated']
        read_only_fields = fields


# ─────────────────────────────────────────────────────────────
# USER
# ─────────────────────────────────────────────────────────────
class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserProfile
        fields = ['id', 'name', 'email', 'account_status', 'is_superuser', 'date_joined']
        read_only_fields = fields


class UserBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserProfile
        fields = ['id', 'name', 'email']
        read_only_fields = fields


class RegisterSerializer(serializers.ModelSerializer):
    name = serializers.CharField(max_length=120)
    email = serializers.EmailField()      # plain field: uniqueness is checked in validate_email
    password = serializers.CharField(write_only=True, min_length=8)
    password2 = serializers.CharField(write_only=True)

    class Meta:
        model = UserProfile
        fields = ['name', 'email', 'password', 'password2']

    def validate_email(self, value):
        value = value.strip()
        if UserProfile.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError('Email already exists.')
        return value

    def validate(self, data):
        if data['password'] != data['password2']:
            raise serializers.ValidationError('Passwords do not match.')
        return data

    def create(self, validated_data):
        validated_data.pop('password2')
        return UserProfile.objects.create_user(
            email=validated_data['email'],
            name=validated_data['name'].strip(),
            password=validated_data['password'],
        )


# ─────────────────────────────────────────────────────────────
# CAR
# ─────────────────────────────────────────────────────────────
class CarSerializer(serializers.ModelSerializer):
    # write: upload a file with the multipart field "image_path"
    image_path = serializers.ImageField(required=False, allow_null=True, write_only=True)
    # read: absolute URL of the uploaded image (null if there is no file on disk)
    image_url = serializers.SerializerMethodField()
    # read: original file name stored in the DB (e.g. "car1.png")
    image_name = serializers.SerializerMethodField()
    # Writable decimal on input (required on create), JSON float on output
    price = SafeDecimalField(max_digits=10, decimal_places=2, min_value=Decimal('0'))

    class Meta:
        model = Car
        fields = [
            'id', 'car_name', 'model', 'price', 'availability', 'description',
            'route', 'allow_custom_route', 'image_path', 'image_url', 'image_name',
        ]

    def get_image_url(self, obj):
        request = self.context.get('request')
        image_data = getattr(obj, 'image_data', None)
        if image_data:
            ver = len(image_data)
            url = f'/api/cars/{obj.id}/image/?v={ver}'
            return request.build_absolute_uri(url) if request else url
        f = obj.image_path
        if not f or not default_storage.exists(f.name):
            return None
        return request.build_absolute_uri(f.url) if request else f.url

    def _encode_image_data(self, uploaded_file):
        """Convert uploaded image to a compact base64 Data URI persisted in MongoDB."""
        import base64
        import io
        if not uploaded_file:
            return None
        try:
            uploaded_file.seek(0)
            raw = uploaded_file.read()
            uploaded_file.seek(0)
        except Exception:
            return None

        try:
            from PIL import Image
            img = Image.open(io.BytesIO(raw))
            img.thumbnail((1000, 1000))
            buf = io.BytesIO()
            if img.mode in ('RGBA', 'LA', 'P'):
                img.save(buf, format='PNG', optimize=True)
                mime = 'image/png'
            else:
                img = img.convert('RGB')
                img.save(buf, format='JPEG', quality=82, optimize=True)
                mime = 'image/jpeg'
            b64 = base64.b64encode(buf.getvalue()).decode('ascii')
            return f'data:{mime};base64,{b64}'
        except Exception:
            mime = getattr(uploaded_file, 'content_type', None) or 'image/jpeg'
            b64 = base64.b64encode(raw).decode('ascii')
            return f'data:{mime};base64,{b64}'

    def create(self, validated_data):
        uploaded = validated_data.get('image_path')
        if uploaded:
            validated_data['image_data'] = self._encode_image_data(uploaded)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        uploaded = validated_data.get('image_path')
        if uploaded:
            validated_data['image_data'] = self._encode_image_data(uploaded)
        return super().update(instance, validated_data)

    def get_image_name(self, obj):
        return os.path.basename(obj.image_path.name) if obj.image_path else None

    def to_internal_value(self, data):
        if hasattr(data, 'get'):
            raw_route = data.get('route')
            if isinstance(raw_route, str):
                data = data.copy()
                data['route'] = raw_route.replace('->', '→').strip()
        return super().to_internal_value(data)

    def validate_route(self, value):
        return value or None          # '' -> None (same as the original admin form)


# ─────────────────────────────────────────────────────────────
# PAYMENT
# ─────────────────────────────────────────────────────────────
class PaymentSerializer(serializers.ModelSerializer):
    amount = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = ['id', 'booking', 'amount', 'payment_status', 'transaction_time']
        read_only_fields = fields

    def get_amount(self, obj):
        return _safe_decimal(obj.amount)


class AdminPaymentSerializer(serializers.ModelSerializer):
    booking_id = serializers.IntegerField(source='booking.id', read_only=True)
    user_name = serializers.CharField(source='booking.user.name', read_only=True)
    car_name = serializers.CharField(source='booking.car.car_name', read_only=True)
    amount = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = ['id', 'booking_id', 'user_name', 'car_name',
                  'amount', 'payment_status', 'transaction_time']
        read_only_fields = fields

    def get_amount(self, obj):
        return _safe_decimal(obj.amount)


# ─────────────────────────────────────────────────────────────
# BOOKING
# ─────────────────────────────────────────────────────────────
class BookingSerializer(serializers.ModelSerializer):
    user = UserBriefSerializer(read_only=True)
    car = CarSerializer(read_only=True)
    payment = serializers.SerializerMethodField()
    final_route = serializers.CharField(read_only=True)
    total_cost = serializers.FloatField(read_only=True)

    class Meta:
        model = Booking
        fields = [
            'id', 'user', 'car', 'custom_route', 'final_route', 'duration',
            'booking_status', 'booking_date', 'pickup_time', 'return_time',
            'total_cost', 'payment',
        ]
        read_only_fields = fields

    def get_payment(self, obj):
        payment = getattr(obj, 'payment', None)
        return PaymentSerializer(payment).data if payment else None


class BookingCreateSerializer(serializers.Serializer):
    car_id = serializers.IntegerField()
    duration = serializers.IntegerField(min_value=1, max_value=365, default=1)
    custom_route = serializers.CharField(max_length=150, required=False,
                                         allow_blank=True, allow_null=True)
