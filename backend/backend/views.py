"""
views.py — DriveNow Car Rental  (REST API only, JSON in / JSON out)

All HTML pages now live in the separate frontend project.
Authentication: DRF Token  ->  header  "Authorization: Token <key>"

Error format (every endpoint):  { "detail": "human readable message" }
"""

from django.conf import settings
from django.contrib.auth import authenticate
from django.db.models import Count
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response

from .models import Booking, Car, CarLocation, Payment, UserProfile
from .serializers import (
    AdminPaymentSerializer, BookingCreateSerializer, BookingSerializer,
    CarSerializer, CarLocationSerializer, RegisterSerializer, UserSerializer,
)


# ─────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────

def _error(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({'detail': message}, status=code)


def _first_error(errors):
    """Turn DRF's {'field': ['msg']} into one readable sentence."""
    for field, msgs in errors.items():
        msg = str(msgs[0] if isinstance(msgs, (list, tuple)) else msgs)
        if field == 'non_field_errors':
            return msg
        label = field.replace('_', ' ').capitalize()
        if 'this field' in msg.lower():
            msg = msg.replace('This field', label).replace('this field', label.lower())
        return msg
    return 'Invalid data.'


class IsSuperUser(BasePermission):
    """Admin panel access (same rule as the old `admin_required` decorator)."""
    message = 'Admin access required.'

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.is_superuser)


def _login_response(user):
    token, _ = Token.objects.get_or_create(user=user)
    return Response({'token': token.key, 'user': UserSerializer(user).data})


# ─────────────────────────────────────────────────────────────
# AUTH
# ─────────────────────────────────────────────────────────────

@api_view(['POST'])
@permission_classes([AllowAny])
def register(request):
    """POST {name, email, password, password2}"""
    ser = RegisterSerializer(data=request.data)
    if not ser.is_valid():
        return _error(_first_error(ser.errors))
    user = ser.save()
    return Response(
        {'detail': 'Account created! Please log in.', 'user': UserSerializer(user).data},
        status=status.HTTP_201_CREATED,
    )


@api_view(['POST'])
@permission_classes([AllowAny])
def login_view(request):
    """POST {email, password}  ->  {token, user}   (superusers may use this too)"""
    email = str(request.data.get('email', '')).strip()
    password = request.data.get('password', '')
    user = authenticate(request, email=email, password=password)
    if not user:
        return _error('Invalid user credentials.', status.HTTP_401_UNAUTHORIZED)
    if user.account_status == 'inactive':
        return _error('Your account is deactivated.', status.HTTP_403_FORBIDDEN)
    return _login_response(user)


@api_view(['POST'])
@permission_classes([AllowAny])
def admin_login(request):
    """POST {email, password}  ->  {token, user}   (superuser only)"""
    email = str(request.data.get('email', '')).strip()
    password = request.data.get('password', '')
    user = authenticate(request, email=email, password=password)
    if not user or not user.is_superuser:
        return _error('Invalid superuser credentials.', status.HTTP_401_UNAUTHORIZED)
    return _login_response(user)


@api_view(['POST'])
def logout_view(request):
    Token.objects.filter(user=request.user).delete()
    return Response({'detail': 'Logged out.'})


@api_view(['GET'])
def me(request):
    return Response(UserSerializer(request.user).data)


# ─────────────────────────────────────────────────────────────
# PUBLIC: HEALTH, CARS & ROUTES
# ─────────────────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([AllowAny])
def health_check(request):
    """GET /api/health/ — service & database health check."""
    db_ok = True
    try:
        Car.objects.count()
    except Exception:
        db_ok = False
    return Response({
        'status': 'ok' if db_ok else 'degraded',
        'service': 'DriveNow Car Rental API',
        'database': 'mongodb' if getattr(settings, 'USE_MONGO', False) else 'sqlite',
        'db_connected': db_ok,
    }, status=status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE)


@api_view(['GET'])
@permission_classes([AllowAny])
def car_list(request):
    cars = Car.objects.all().order_by('id')
    return Response(CarSerializer(cars, many=True, context={'request': request}).data)


@api_view(['GET'])
@permission_classes([AllowAny])
def car_detail(request, car_id):
    car = get_object_or_404(Car, id=car_id)
    return Response(CarSerializer(car, context={'request': request}).data)


@api_view(['GET'])
@permission_classes([AllowAny])
def car_image(request, car_id):
    """Serve car image directly from MongoDB image_data (persists across Render restarts)."""
    import base64
    from django.http import HttpResponse, FileResponse, Http404
    from django.core.files.storage import default_storage

    car = get_object_or_404(Car, id=car_id)
    image_data = getattr(car, 'image_data', None)
    if image_data and image_data.startswith('data:') and ',' in image_data:
        header, b64 = image_data.split(',', 1)
        mime = header[5:].split(';', 1)[0] or 'image/jpeg'
        resp = HttpResponse(base64.b64decode(b64), content_type=mime)
        resp['Cache-Control'] = 'public, max-age=86400'
        return resp

    if car.image_path and default_storage.exists(car.image_path.name):
        resp = FileResponse(car.image_path.open('rb'))
        resp['Cache-Control'] = 'public, max-age=86400'
        return resp

    raise Http404('Car image not found.')


@api_view(['GET'])
@permission_classes([AllowAny])
def route_list(request):
    """Route choices + how many cars run each route (used by the landing page)."""
    # Count cars per route from database
    raw_counts = dict(
        Car.objects.exclude(route__isnull=True).exclude(route__exact='')
        .values_list('route')
        .annotate(n=Count('id'))
        .values_list('route', 'n')
    )

    def normalize(val):
        return val.replace('->', '→').strip() if val else ''

    # Normalize counts mapping so both "->" and "→" map properly
    counts = {}
    for r_val, count in raw_counts.items():
        norm = normalize(r_val)
        counts[norm] = counts.get(norm, 0) + count

    # Collect known predefined routes
    seen_routes = set()
    result = []
    for value, label in Car.ROUTE_CHOICES:
        norm = normalize(value)
        seen_routes.add(norm)
        result.append({
            'value': value,
            'label': label,
            'car_count': counts.get(norm, 0)
        })

    # Also include any actual routes from DB not in predefined choices (e.g. Cox's Bazar, Rajshahi, Barisal)
    for r_val, count in raw_counts.items():
        norm = normalize(r_val)
        if norm and norm not in seen_routes:
            seen_routes.add(norm)
            result.append({
                'value': norm,
                'label': norm,
                'car_count': count
            })

    return Response(result)


# ─────────────────────────────────────────────────────────────
# LOGGED-IN USER: BOOKINGS & PAYMENT
# ─────────────────────────────────────────────────────────────

@api_view(['GET', 'POST'])
def bookings(request):
    """
    GET  -> my bookings (newest first)
    POST -> {car_id, duration, custom_route?}  creates booking + pending payment
    """
    ctx = {'request': request}

    if request.method == 'GET':
        qs = Booking.objects.filter(user=request.user).select_related('car', 'payment')
        return Response(BookingSerializer(qs, many=True, context=ctx).data)

    ser = BookingCreateSerializer(data=request.data)
    if not ser.is_valid():
        return _error(_first_error(ser.errors))
    data = ser.validated_data

    car = get_object_or_404(Car, id=data['car_id'])
    if not car.availability:
        return _error('Car not available.')

    custom_route = (data.get('custom_route') or '').strip()
    if car.allow_custom_route and not custom_route:
        return _error('Please enter your route.')

    booking = Booking.objects.create(
        user=request.user,
        car=car,
        custom_route=custom_route if car.allow_custom_route else None,
        duration=data['duration'],
    )
    Payment.objects.create(booking=booking, amount=booking.total_cost)

    booking = Booking.objects.select_related('car', 'payment').get(pk=booking.pk)
    return Response(BookingSerializer(booking, context=ctx).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
def booking_detail(request, booking_id):
    booking = get_object_or_404(
        Booking.objects.select_related('car', 'payment'), id=booking_id, user=request.user
    )
    return Response(BookingSerializer(booking, context={'request': request}).data)


@api_view(['POST'])
def return_car(request, booking_id):
    """
    User নিজে car ফেরত দিলে এই endpoint call হবে।
    Booking 'confirmed' থাকলেই return করা যাবে।
    return_time auto-record হবে।
    """
    booking = get_object_or_404(Booking, id=booking_id, user=request.user)

    if booking.booking_status != 'confirmed':
        return _error('Only confirmed bookings can be returned.')

    booking.complete()   # sets return_time + marks car available

    booking = Booking.objects.select_related('car', 'payment').get(pk=booking.pk)
    return Response({
        'detail': f'Car returned successfully! Return time: {booking.return_time}',
        'booking': BookingSerializer(booking, context={'request': request}).data,
    })


@api_view(['POST'])
def process_payment(request):
    """POST {booking_id, action: 'success' | 'fail'}   (simulated payment)"""
    booking = get_object_or_404(Booking, id=request.data.get('booking_id'), user=request.user)
    payment = get_object_or_404(Payment, booking=booking)

    if payment.payment_status != 'pending':
        return _error('This payment has already been processed.')

    if request.data.get('action', 'success') == 'success':
        # Re-read car state right before confirming (djongo has no select_for_update)
        car = Car.objects.get(pk=booking.car_id)
        if car.active_booking(exclude_booking=booking) or not car.availability:
            payment.payment_status = 'failed'
            payment.save()
            booking.booking_status = 'cancelled'
            booking.save()
            return _error('Sorry, this car was just booked by another customer.')
        payment.mark_success()
        message = 'Payment successful!'
    else:
        payment.mark_failed()
        message = 'Payment failed.'

    booking = Booking.objects.select_related('car', 'payment').get(pk=booking.pk)
    return Response({
        'detail': message,
        'booking': BookingSerializer(booking, context={'request': request}).data,
    })


# ─────────────────────────────────────────────────────────────
# ADMIN  (superuser only)
# ─────────────────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsSuperUser])
def admin_stats(request):
    return Response({
        'cars': Car.objects.count(),
        'bookings': Booking.objects.count(),
        'users': UserProfile.objects.count(),
        'payments': Payment.objects.count(),
    })


# ── cars ──────────────────────────────────────────────────────

@api_view(['GET', 'POST'])
@permission_classes([IsSuperUser])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def admin_cars(request):
    """GET list | POST create (multipart/form-data, image field = image_path)"""
    ctx = {'request': request}
    if request.method == 'GET':
        return Response(CarSerializer(Car.objects.all().order_by('id'), many=True, context=ctx).data)

    ser = CarSerializer(data=request.data, context=ctx)
    if not ser.is_valid():
        return _error(_first_error(ser.errors))
    car = ser.save()
    return Response(CarSerializer(car, context=ctx).data, status=status.HTTP_201_CREATED)


@api_view(['PATCH', 'DELETE'])
@permission_classes([IsSuperUser])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def admin_car_detail(request, car_id):
    """PATCH update any car field (e.g. {route}) | DELETE remove the car"""
    car = get_object_or_404(Car, id=car_id)
    ctx = {'request': request}

    if request.method == 'DELETE':
        name = car.car_name
        car.delete()
        return Response({'detail': f'Car "{name}" deleted.'})

    ser = CarSerializer(car, data=request.data, partial=True, context=ctx)
    if not ser.is_valid():
        return _error(_first_error(ser.errors))
    car = ser.save()
    return Response(CarSerializer(car, context=ctx).data)


@api_view(['POST'])
@permission_classes([IsSuperUser])
def admin_toggle_car(request, car_id):
    car = get_object_or_404(Car, id=car_id)
    car.availability = not car.availability
    car.save()
    return Response(CarSerializer(car, context={'request': request}).data)


# ── bookings ──────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsSuperUser])
def admin_bookings(request):
    qs = Booking.objects.select_related('user', 'car', 'payment')
    return Response(BookingSerializer(qs, many=True, context={'request': request}).data)


@api_view(['POST'])
@permission_classes([IsSuperUser])
def admin_booking_action(request, booking_id, action):
    """action = approve | cancel | complete"""
    booking = get_object_or_404(Booking, id=booking_id)
    if action == 'approve':
        if booking.booking_status == 'cancelled':
            return _error('Cancelled bookings cannot be approved.')
        if booking.booking_status == 'completed':
            return _error('Completed bookings cannot be approved.')
        if booking.booking_status == 'confirmed':
            return _error('Booking is already confirmed.')
        car = Car.objects.get(pk=booking.car_id)
        if car.active_booking(exclude_booking=booking) or not car.availability:
            return _error('Car is currently booked and not available.')
        booking.confirm()
        message = f'Booking #{booking.id} confirmed.'
    elif action == 'cancel':
        if booking.booking_status == 'cancelled':
            return _error('Booking is already cancelled.')
        if booking.booking_status == 'completed':
            return _error('Completed bookings cannot be cancelled.')
        booking.cancel()
        message = f'Booking #{booking.id} cancelled.'
    elif action == 'complete':
        if booking.booking_status != 'confirmed':
            return _error('Only confirmed bookings can be completed.')
        booking.complete()
        message = f'Booking #{booking.id} completed.'
    else:
        return _error('Invalid action.')
    booking = Booking.objects.select_related('user', 'car', 'payment').get(pk=booking.pk)
    return Response({'detail': message,
                     'booking': BookingSerializer(booking, context={'request': request}).data})


# ── users ─────────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsSuperUser])
def admin_users(request):
    return Response(UserSerializer(UserProfile.objects.all().order_by('id'), many=True).data)


@api_view(['POST'])
@permission_classes([IsSuperUser])
def admin_user_toggle(request, user_id):
    user = get_object_or_404(UserProfile, id=user_id)
    if user.pk == request.user.pk and user.account_status == 'active':
        return _error('You cannot deactivate your own account.')
    if user.account_status == 'active':
        user.account_status = 'inactive'
        Token.objects.filter(user=user).delete()
        message = f'User "{user.name}" deactivated.'
    else:
        user.account_status = 'active'
        message = f'User "{user.name}" activated.'
    user.save()
    return Response({'detail': message, 'user': UserSerializer(user).data})


# ── payments ──────────────────────────────────────────────────

@api_view(['GET'])
@permission_classes([IsSuperUser])
def admin_payments(request):
    qs = Payment.objects.select_related('booking', 'booking__user', 'booking__car') \
                        .order_by('-transaction_time')
    return Response(AdminPaymentSerializer(qs, many=True).data)


# ─────────────────────────────────────────────────────────────
# CAR LOCATION TRACKER
# ─────────────────────────────────────────────────────────────

@api_view(['GET'])
def car_location(request, car_id):
    """
    GET — Car এর current location দেখাও।
    User: নিজের confirmed/pending booking এর car এর location দেখতে পাবে।
    Admin: যেকোনো car এর location দেখতে পাবে।
    """
    car = get_object_or_404(Car, id=car_id)

    # Non-admin users: শুধু নিজের active booking এর car track করতে পারবে
    if not (request.user.is_authenticated and request.user.is_superuser):
        if not request.user.is_authenticated:
            return _error('Authentication required.', status.HTTP_401_UNAUTHORIZED)
        has_booking = Booking.objects.filter(
            user=request.user,
            car=car,
            booking_status__in=['pending', 'confirmed'],
        ).exists()
        if not has_booking:
            return _error('You do not have an active booking for this car.', status.HTTP_403_FORBIDDEN)

    # Location get or create (default: Dhaka)
    loc, _ = CarLocation.objects.get_or_create(
        car=car,
        defaults={'latitude': 23.8103, 'longitude': 90.4125, 'location_name': 'Dhaka, Bangladesh'},
    )
    return Response(CarLocationSerializer(loc).data)


@api_view(['POST'])
@permission_classes([IsSuperUser])
def admin_update_location(request, car_id):
    """
    POST {latitude, longitude, location_name}
    Admin car এর location update করবে।
    """
    car = get_object_or_404(Car, id=car_id)
    lat  = request.data.get('latitude')
    lng  = request.data.get('longitude')
    name = request.data.get('location_name', '').strip()

    if lat is None or lng is None:
        return _error('latitude and longitude are required.')

    try:
        lat = float(lat)
        lng = float(lng)
    except (TypeError, ValueError):
        return _error('latitude and longitude must be numbers.')

    if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
        return _error('Invalid coordinates.')

    loc, _ = CarLocation.objects.get_or_create(car=car)
    loc.latitude = lat
    loc.longitude = lng
    if name:
        loc.location_name = name
    loc.save()

    return Response({
        'detail': f'Location updated for {car.car_name}.',
        'location': CarLocationSerializer(loc).data,
    })


@api_view(['GET'])
@permission_classes([IsSuperUser])
def admin_all_locations(request):
    """Admin: সব car এর location একসাথে দেখো (map overview)."""
    cars = Car.objects.all().order_by('id')
    result = []
    for car in cars:
        loc, _ = CarLocation.objects.get_or_create(
            car=car,
            defaults={'latitude': 23.8103, 'longitude': 90.4125, 'location_name': 'Dhaka, Bangladesh'},
        )
        result.append({
            'car_id': car.id,
            'car_name': car.car_name,
            'model': car.model,
            'availability': car.availability,
            'route': car.route,
            'location': CarLocationSerializer(loc).data,
        })
    return Response(result)
