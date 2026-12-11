import { useEffect, useState, useRef } from 'react';
import { io } from 'socket.io-client';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../api';
import { session } from '../api/client';
import { getRouteForBooking, calculateDistanceKm } from '../utils/routes';
import { X, Navigation, Gauge, Compass, MapPin, Clock } from 'lucide-react';

const userCarIcon = L.divIcon({
  className: 'custom-user-car-marker',
  html: `
    <div class="flex items-center justify-center w-10 h-10 rounded-full shadow-xl bg-emerald-600 border-2 border-white text-white animate-bounce">
      <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.5 2.8C2.1 11 2 11.5 2 12v4c0 .6.4 1 1 1h2"/>
        <circle cx="7" cy="17" r="2"/>
        <path d="M9 17h6"/>
        <circle cx="17" cy="17" r="2"/>
      </svg>
    </div>
  `,
  iconSize: [40, 40],
  iconAnchor: [20, 20]
});

function MapRecenter({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center && center[0] && center[1]) {
      map.panTo(center, { animate: true, duration: 1 });
    }
  }, [center, map]);
  return null;
}

export default function UserTrackingModal({ booking, onClose }) {
  const [telemetry, setTelemetry] = useState(null);
  const [history, setHistory] = useState([]);
  const socketRef = useRef(null);

  useEffect(() => {
    if (!booking) return;
    let active = true;
    let simTimer = null;

    const startClientSimulation = (seedCoords) => {
      const route = getRouteForBooking(booking.final_route);
      let idx = 0;
      let subStep = 0;
      const subSteps = 4;
      let dist = 0;
      let prevCoord = seedCoords || route[0].coords;

      const emitStep = () => {
        if (!active) return;
        const curr = route[idx];
        const next = route[(idx + 1) % route.length];
        const t = subStep / subSteps;
        const lng = curr.coords[0] + (next.coords[0] - curr.coords[0]) * t;
        const lat = curr.coords[1] + (next.coords[1] - curr.coords[1]) * t;
        dist = Number((dist + calculateDistanceKm(prevCoord, [lng, lat])).toFixed(2));
        prevCoord = [lng, lat];

        setTelemetry({
          latitude: lat,
          longitude: lng,
          locationName: curr.name,
          speedKmH: curr.speed,
          distanceCoveredKm: dist,
          updatedAt: new Date().toISOString(),
        });
        setHistory((prev) => {
          const last = prev[prev.length - 1];
          if (last && last[0] === lat && last[1] === lng) return prev;
          return [...prev.slice(-150), [lat, lng]];
        });

        subStep += 1;
        if (subStep >= subSteps) {
          subStep = 0;
          idx = (idx + 1) % route.length;
        }
      };

      emitStep();
      simTimer = setInterval(emitStep, 1500);
    };

    const loadTracking = async () => {
      try {
        let data;
        try {
          data = await api.tracking.getRentalTracking(booking.id);
        } catch {
          await api.tracking.startTracking(booking.id, {
            carId: booking.car?.id,
            routeName: booking.final_route,
          });
          data = await api.tracking.getRentalTracking(booking.id);
        }

        if (active && data?.currentLocation?.coordinates) {
          setTelemetry({
            latitude: data.currentLocation.coordinates[1],
            longitude: data.currentLocation.coordinates[0],
            locationName: data.locationName,
            speedKmH: data.speedKmH || 0,
            distanceCoveredKm: data.distanceCoveredKm || 0,
            updatedAt: data.lastUpdated,
          });
        }

        const pts = await api.tracking.getRentalHistory(booking.id).catch(() => []);
        if (active && Array.isArray(pts)) {
          setHistory(
            pts
              .filter((p) => p?.coordinates?.length >= 2)
              .map((p) => [p.coordinates[1], p.coordinates[0]])
          );
        }
      } catch {
        // Fallback: load Django saved location and run live client-side route simulation
        let seedCoords = null;
        try {
          const loc = await api.carLocation(booking.car.id);
          if (loc) seedCoords = [loc.longitude, loc.latitude];
        } catch { /* ignore */ }
        if (active) startClientSimulation(seedCoords);
      }
    };

    loadTracking();

    const socket = io((import.meta.env.VITE_TRACKING_URL || 'http://localhost:5001').replace(/\/$/, ''), {
      auth: { token: session.token },
      reconnectionAttempts: 2,
      timeout: 4000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
      }
      socket.emit('join:rental', { rentalId: booking.id, token: session.token });
    });

    socket.on('location:update', (payload) => {
      if (!active || !payload?.latitude || !payload?.longitude) return;
      setTelemetry(payload);
      setHistory((prev) => {
        const last = prev[prev.length - 1];
        if (last && last[0] === payload.latitude && last[1] === payload.longitude) return prev;
        return [...prev, [payload.latitude, payload.longitude]];
      });
    });

    return () => {
      active = false;
      if (simTimer) clearInterval(simTimer);
      if (socketRef.current) {
        socketRef.current.emit('leave:rental', { rentalId: booking.id });
        socketRef.current.disconnect();
      }
    };
  }, [booking]);

  if (!booking) return null;

  const currentCoords = telemetry
    ? [telemetry.latitude, telemetry.longitude]
    : [23.8103, 90.4125];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-2xl border border-dark/20 flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between bg-dark px-6 py-4 text-cream">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sage text-dark">
              <Navigation className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-head text-lg font-bold">{booking.car.car_name} — Live GPS Tracking</h3>
              <p className="text-xs text-cream/70">
                Route: {booking.final_route} • <span className="text-amber-300 font-semibold">Simulated Demo</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-full bg-white/10 p-2 text-cream hover:bg-white/20 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body: Map View */}
        <div className="relative h-[420px] w-full bg-slate-100">
          <MapContainer
            center={currentCoords}
            zoom={13}
            scrollWheelZoom={true}
            className="h-full w-full z-0"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <MapRecenter center={currentCoords} />

            {history.length > 1 && (
              <Polyline
                positions={history}
                pathOptions={{ color: '#059669', weight: 5, dashArray: '6, 6' }}
              />
            )}

            <Marker position={currentCoords} icon={userCarIcon}>
              <Popup>
                <div className="text-xs p-1">
                  <strong>{booking.car.car_name}</strong>
                  <div>{telemetry?.locationName || 'In Transit'}</div>
                  <div>Speed: {telemetry?.speedKmH || 0} km/h</div>
                </div>
              </Popup>
            </Marker>
          </MapContainer>
        </div>

        {/* Modal Footer: Live Telemetry Bar */}
        <div className="bg-cream/40 p-4 border-t border-dark/10 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-white p-3 border border-dark/10">
            <div className="flex items-center gap-1.5 text-muted mb-1">
              <Gauge className="h-3.5 w-3.5 text-dark" /> Speed
            </div>
            <div className="font-head text-base font-bold text-dark">
              {telemetry?.speedKmH || 0} km/h
            </div>
          </div>

          <div className="rounded-xl bg-white p-3 border border-dark/10">
            <div className="flex items-center gap-1.5 text-muted mb-1">
              <Compass className="h-3.5 w-3.5 text-dark" /> Distance Traveled
            </div>
            <div className="font-head text-base font-bold text-dark">
              {telemetry?.distanceCoveredKm || 0} km
            </div>
          </div>

          <div className="rounded-xl bg-white p-3 border border-dark/10">
            <div className="flex items-center gap-1.5 text-muted mb-1">
              <MapPin className="h-3.5 w-3.5 text-dark" /> Location
            </div>
            <div className="font-medium text-dark truncate">
              {telemetry?.locationName || 'Detecting GPS...'}
            </div>
          </div>

          <div className="rounded-xl bg-white p-3 border border-dark/10">
            <div className="flex items-center gap-1.5 text-muted mb-1">
              <Clock className="h-3.5 w-3.5 text-dark" /> Last Update
            </div>
            <div className="font-medium text-dark">
              {telemetry?.updatedAt ? new Date(telemetry.updatedAt).toLocaleTimeString() : 'Connecting...'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
