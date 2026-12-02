/**
 * Every backend endpoint as a small function — pages never write URLs by hand.
 */
import { request } from './client';

export const api = {
  // auth
  register: (payload) => request('/auth/register/', { method: 'POST', json: payload, auth: false }),
  login: (email, password) => request('/auth/login/', { method: 'POST', json: { email, password }, auth: false }),
  adminLogin: (email, password) => request('/auth/admin-login/', { method: 'POST', json: { email, password }, auth: false }),
  logout: () => request('/auth/logout/', { method: 'POST' }),
  me: () => request('/auth/me/'),

  // public (cached briefly for instant navigation)
  cars: () => request('/cars/', { auth: false, cacheTtl: 30000 }),
  car: (id) => request(`/cars/${id}/`, { auth: false, cacheTtl: 15000 }),
  routes: () => request('/routes/', { auth: false, cacheTtl: 60000 }),

  // logged-in user
  bookings: () => request('/bookings/'),
  booking: (id) => request(`/bookings/${id}/`),
  createBooking: (payload) => request('/bookings/', { method: 'POST', json: payload }),
  returnCar: (bookingId) => request(`/bookings/${bookingId}/return/`, { method: 'POST' }),
  processPayment: (bookingId, action) =>
    request('/payments/process/', { method: 'POST', json: { booking_id: bookingId, action } }),

  // real-time vehicle tracking simulation
  tracking: (() => {
    const base = (import.meta.env.VITE_TRACKING_URL || 'http://localhost:5001').replace(/\/$/, '');
    return {
      baseUrl: base,
      getRentalTracking: (rentalId) => fetch(`${base}/api/tracking/${rentalId}`).then(r => r.json()),
      getRentalHistory: (rentalId) => fetch(`${base}/api/tracking/${rentalId}/history`).then(r => r.json()),
      getAllVehicles: () => fetch(`${base}/api/tracking/vehicles`).then(r => r.json()),
      startTracking: (rentalId, payload = {}) => fetch(`${base}/api/tracking/start/${rentalId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(r => r.json()),
      pauseTracking: (rentalId) => fetch(`${base}/api/tracking/pause/${rentalId}`, { method: 'POST' }).then(r => r.json()),
      setSpeed: (rentalId, speed) => fetch(`${base}/api/tracking/speed/${rentalId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speed })
      }).then(r => r.json()),
      stopTracking: (rentalId) => fetch(`${base}/api/tracking/stop/${rentalId}`, { method: 'POST' }).then(r => r.json()),
      getStaticParkings: () => fetch(`${base}/api/static-locations/cars`).then(r => r.json()),
      updateStaticParking: (payload) => fetch(`${base}/api/static-locations/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(r => r.json()),
    };
  })(),

  // admin
  admin: {
    stats: () => request('/admin/stats/'),
    cars: () => request('/admin/cars/'),
    createCar: (formData) => request('/admin/cars/', { method: 'POST', form: formData }),
    updateCar: (id, payload) => {
      if (payload instanceof FormData) {
        return request(`/admin/cars/${id}/`, { method: 'PATCH', form: payload });
      }
      return request(`/admin/cars/${id}/`, { method: 'PATCH', json: payload });
    },
    deleteCar: (id) => request(`/admin/cars/${id}/`, { method: 'DELETE' }),
    toggleCar: (id) => request(`/admin/cars/${id}/toggle/`, { method: 'POST' }),
    bookings: () => request('/admin/bookings/'),
    bookingAction: (id, action) => request(`/admin/bookings/${id}/${action}/`, { method: 'POST' }),
    users: () => request('/admin/users/'),
    toggleUser: (id) => request(`/admin/users/${id}/toggle/`, { method: 'POST' }),
    payments: () => request('/admin/payments/'),
  },
};
