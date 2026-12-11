import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../../api';
import { session } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { carImage, FALLBACK_IMAGE } from '../../utils/format';
import { getRouteForBooking, calculateDistanceKm } from '../../utils/routes';
import {
  Navigation,
  Car as CarIcon,
  AlertTriangle,
  Play,
  Pause,
  RotateCcw,
  Clock,
  Gauge,
  MapPin,
  Compass,
  CheckCircle2,
  Calendar,
  Layers,
  History
} from 'lucide-react';

// Custom Map Marker Icons using Leaflet divIcon with Lucide SVG styling
const createCarIcon = (isOverdue, isSelected) => {
  const bgClass = isOverdue ? 'bg-red-600 animate-pulse ring-4 ring-red-300' : 'bg-emerald-600 ring-4 ring-emerald-200';
  const border = isSelected ? 'border-2 border-yellow-400 scale-125' : '';
  return L.divIcon({
    className: 'custom-car-marker',
    html: `
      <div class="relative flex items-center justify-center w-10 h-10 rounded-full shadow-lg text-white ${bgClass} ${border} transition-all duration-300">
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
};

const createParkingIcon = () => {
  return L.divIcon({
    className: 'custom-parking-marker',
    html: `
      <div class="flex items-center justify-center w-8 h-8 rounded-lg shadow-md bg-blue-600 text-white font-bold border-2 border-white text-xs">
        P
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16]
  });
};

// Map auto-focus helper component (only flies when selection/filter changes, not every GPS tick)
function MapCenterController({ center, zoom, triggerKey }) {
  const map = useMap();
  useEffect(() => {
    if (center && center[0] && center[1]) {
      map.flyTo(center, zoom || 13, { duration: 1.0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerKey, zoom, map]);
  return null;
}

// Map Click Listener to pick parking spot
function MapClickPicker({ onLocationPicked }) {
  useMapEvents({
    click(e) {
      if (onLocationPicked) {
        onLocationPicked(e.latlng.lat, e.latlng.lng);
      }
    }
  });
  return null;
}

export default function AdminTracking() {
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const initialRentalId = Number(searchParams.get('rentalId')) || null;
  const [vehicles, setVehicles] = useState([]);
  const [selectedRentalId, setSelectedRentalId] = useState(initialRentalId);
  const [filter, setFilter] = useState('all'); // all | active | overdue | returned | parking
  const [speed, setSpeed] = useState(1);
  const [historyPoints, setHistoryPoints] = useState([]);
  const [showHistory, setShowHistory] = useState(true);
  const [parkingCars, setParkingCars] = useState([]);
  const [pickingForCar, setPickingForCar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [socketConnected, setSocketConnected] = useState(false);

  const socketRef = useRef(null);
  const simStateRef = useRef(new Map());
  const simHistoryRef = useRef(new Map());

  // Load vehicles from tracking service, with automatic fallback to Django REST API
  const refreshVehicles = async () => {
    try {
      const data = await api.tracking.getAllVehicles();
      const normalized = (Array.isArray(data) ? data : []).map((v) => ({
        ...v,
        carImage: carImage({ id: v.carId, image_url: v.carImage }),
      }));
      setVehicles(normalized);
      if (!selectedRentalId && normalized.length > 0) {
        setSelectedRentalId(normalized[0].rentalId);
      }
    } catch {
      try {
        const [bookings, locs] = await Promise.all([api.admin.bookings(), api.admin.locations()]);
        const locMap = new Map((locs || []).map((l) => [l.car_id, l]));
        const fallback = (bookings || []).map((b) => {
          const entry = locMap.get(b.car.id);
          const loc = entry?.location;
          const route = getRouteForBooking(b.final_route);
          const isConfirmed = b.booking_status === 'confirmed';
          const initialCoord = isConfirmed
            ? route[0].coords
            : [loc?.longitude ?? 90.4125, loc?.latitude ?? 23.8103];
          const bookingDate = new Date(b.booking_date);
          const durationDays = Number(b.duration) || 1;
          const expectedReturn = new Date(bookingDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

          if (!simStateRef.current.has(b.id)) {
            simStateRef.current.set(b.id, {
              route,
              idx: 0,
              subStep: 0,
              distance: 0,
              prevCoord: initialCoord,
              active: isConfirmed,
            });
            simHistoryRef.current.set(b.id, [[initialCoord[1], initialCoord[0]]]);
          }

          return {
            rentalId: b.id,
            carId: b.car.id,
            carName: b.car.car_name,
            model: b.car.model,
            carImage: carImage(b.car),
            route: b.final_route,
            userName: b.user?.name || 'Customer',
            userEmail: b.user?.email || '',
            bookingStatus: b.booking_status,
            durationDays,
            bookingDate: b.booking_date,
            pickupTime: b.pickup_time,
            returnTime: b.return_time,
            expectedReturnTime: expectedReturn,
            isOverdue: new Date() > expectedReturn && b.booking_status !== 'completed',
            tracking: {
              currentLocation: { type: 'Point', coordinates: initialCoord },
              locationName: isConfirmed ? route[0].name : (loc?.location_name || 'Dhaka, Bangladesh'),
              speedKmH: isConfirmed ? route[0].speed : 0,
              distanceCoveredKm: 0,
              lastUpdated: loc?.last_updated || b.booking_date,
              trackingStatus: isConfirmed ? 'active' : 'paused',
            },
          };
        });
        setVehicles(fallback);
        if (!selectedRentalId && fallback.length > 0) {
          setSelectedRentalId(fallback[0].rentalId);
        }
      } catch (err) {
        toast('Failed to load tracking data: ' + err.message, 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  const loadParkingCars = async () => {
    try {
      const parkings = await api.tracking.getStaticParkings();
      setParkingCars(
        (Array.isArray(parkings) ? parkings : []).map((c) => ({
          ...c,
          carImage: carImage({ id: c.id, image_url: c.carImage }),
        }))
      );
    } catch {
      try {
        const [cars, locs] = await Promise.all([api.admin.cars(), api.admin.locations()]);
        const locMap = new Map((locs || []).map((l) => [l.car_id, l]));
        setParkingCars(
          (cars || []).map((c) => {
            const entry = locMap.get(c.id);
            const loc = entry?.location;
            return {
              id: c.id,
              car_name: c.car_name,
              carName: c.car_name,
              carImage: carImage(c),
              model: c.model,
              route: c.route,
              availability: c.availability,
              parking: {
                address: loc?.location_name || 'Dhaka, Bangladesh',
                location: {
                  coordinates: [loc?.longitude ?? 90.4125, loc?.latitude ?? 23.8103],
                },
              },
            };
          })
        );
      } catch (err) {
        console.error(err);
      }
    }
  };

  useEffect(() => {
    refreshVehicles();
    loadParkingCars();

    // Connect to Socket.IO tracking server
    const socket = io((import.meta.env.VITE_TRACKING_URL || 'http://localhost:5001').replace(/\/$/, ''), {
      auth: { token: session.token },
      reconnectionAttempts: 2,
      timeout: 4000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
    });
    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('connect_error', () => setSocketConnected(false));

    // Real-time broadcast for admin
    socket.on('admin:location:update', (payload) => {
      setVehicles((prev) =>
        prev.map((v) => {
          if (v.rentalId === payload.rentalId) {
            return {
              ...v,
              isOverdue: payload.isOverdue,
              tracking: {
                ...(v.tracking || {}),
                currentLocation: {
                  type: 'Point',
                  coordinates: [payload.longitude, payload.latitude]
                },
                locationName: payload.locationName,
                speedKmH: payload.speedKmH,
                distanceCoveredKm: payload.distanceCoveredKm,
                lastUpdated: payload.updatedAt,
                trackingStatus: 'active'
              }
            };
          }
          return v;
        })
      );
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  // Client-side GPS movement simulation when Node Socket.IO tracking service is offline
  useEffect(() => {
    if (socketConnected) return undefined;
    const intervalMs = Math.max(350, Math.round(1500 / speed));

    const timer = setInterval(() => {
      let moved = false;
      setVehicles((prev) =>
        prev.map((v) => {
          const sim = simStateRef.current.get(v.rentalId);
          if (!sim || !sim.active) return v;
          moved = true;

          const curr = sim.route[sim.idx];
          const next = sim.route[(sim.idx + 1) % sim.route.length];
          const subSteps = 4;
          const t = sim.subStep / subSteps;
          const lng = curr.coords[0] + (next.coords[0] - curr.coords[0]) * t;
          const lat = curr.coords[1] + (next.coords[1] - curr.coords[1]) * t;

          sim.distance = Number((sim.distance + calculateDistanceKm(sim.prevCoord, [lng, lat])).toFixed(2));
          sim.prevCoord = [lng, lat];

          const hist = simHistoryRef.current.get(v.rentalId) || [];
          const last = hist[hist.length - 1];
          if (!last || last[0] !== lat || last[1] !== lng) {
            hist.push([lat, lng]);
            if (hist.length > 200) hist.shift();
            simHistoryRef.current.set(v.rentalId, hist);
          }

          sim.subStep += 1;
          if (sim.subStep >= subSteps) {
            sim.subStep = 0;
            sim.idx = (sim.idx + 1) % sim.route.length;
          }

          return {
            ...v,
            tracking: {
              ...(v.tracking || {}),
              currentLocation: { type: 'Point', coordinates: [lng, lat] },
              locationName: curr.name,
              speedKmH: curr.speed,
              distanceCoveredKm: sim.distance,
              lastUpdated: new Date().toISOString(),
              trackingStatus: 'active',
            },
          };
        })
      );

      if (moved && selectedRentalId) {
        const hist = simHistoryRef.current.get(selectedRentalId);
        if (hist) setHistoryPoints([...hist]);
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [socketConnected, speed, selectedRentalId]);

  // Fetch history for selected vehicle
  useEffect(() => {
    if (!selectedRentalId) return;
    if (!socketConnected) {
      const hist = simHistoryRef.current.get(selectedRentalId) || [];
      setHistoryPoints([...hist]);
      return;
    }
    api.tracking.getRentalHistory(selectedRentalId)
      .then((history) => {
        setHistoryPoints(
          (Array.isArray(history) ? history : []).map((h) => [h.coordinates[1], h.coordinates[0]])
        );
      })
      .catch(console.error);
  }, [selectedRentalId, socketConnected]);

  const selectedVehicle = vehicles.find((v) => v.rentalId === selectedRentalId);

  // Controls (work both with Node Socket.IO server and client-side simulation fallback)
  const handleStart = async (rentalId) => {
    if (!socketConnected) {
      const sim = simStateRef.current.get(rentalId);
      if (sim) sim.active = true;
      setVehicles((prev) =>
        prev.map((v) =>
          v.rentalId === rentalId
            ? { ...v, tracking: { ...(v.tracking || {}), trackingStatus: 'active' } }
            : v
        )
      );
      toast(`Live GPS simulation started for Rental #${rentalId}`, 'success');
      return;
    }
    try {
      await api.tracking.startTracking(rentalId, { speed });
      toast(`Tracking resumed for Rental #${rentalId}`, 'success');
      refreshVehicles();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handlePause = async (rentalId) => {
    if (!socketConnected) {
      const sim = simStateRef.current.get(rentalId);
      if (sim) sim.active = false;
      setVehicles((prev) =>
        prev.map((v) =>
          v.rentalId === rentalId
            ? { ...v, tracking: { ...(v.tracking || {}), speedKmH: 0, trackingStatus: 'paused' } }
            : v
        )
      );
      toast(`Tracking paused for Rental #${rentalId}`, 'info');
      return;
    }
    try {
      await api.tracking.pauseTracking(rentalId);
      toast(`Tracking paused for Rental #${rentalId}`, 'info');
      refreshVehicles();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleStop = async (rentalId) => {
    if (!window.confirm('Stop simulation and reset vehicle tracking?')) return;
    if (!socketConnected) {
      const sim = simStateRef.current.get(rentalId);
      if (sim) {
        sim.active = false;
        sim.idx = 0;
        sim.subStep = 0;
        sim.distance = 0;
        sim.prevCoord = sim.route[0].coords;
        simHistoryRef.current.set(rentalId, [[sim.route[0].coords[1], sim.route[0].coords[0]]]);
        if (selectedRentalId === rentalId) {
          setHistoryPoints([[sim.route[0].coords[1], sim.route[0].coords[0]]]);
        }
        setVehicles((prev) =>
          prev.map((v) =>
            v.rentalId === rentalId
              ? {
                  ...v,
                  tracking: {
                    ...(v.tracking || {}),
                    currentLocation: { type: 'Point', coordinates: sim.route[0].coords },
                    locationName: sim.route[0].name,
                    speedKmH: 0,
                    distanceCoveredKm: 0,
                    trackingStatus: 'stopped',
                  },
                }
              : v
          )
        );
      }
      toast(`Tracking stopped for Rental #${rentalId}`, 'info');
      return;
    }
    try {
      await api.tracking.stopTracking(rentalId);
      toast(`Tracking stopped for Rental #${rentalId}`, 'info');
      refreshVehicles();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSpeedChange = async (newSpeed) => {
    setSpeed(newSpeed);
    if (!socketConnected) {
      toast(`Simulation speed set to ${newSpeed}x`, 'info');
      return;
    }
    try {
      if (selectedRentalId) {
        await api.tracking.setSpeed(selectedRentalId, newSpeed);
        toast(`Simulation speed set to ${newSpeed}x`, 'info');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleMapClickForParking = async (lat, lng) => {
    if (!pickingForCar) return;
    const address = `Custom Hub (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    try {
      try {
        await api.tracking.updateStaticParking({
          carId: pickingForCar.id,
          latitude: lat,
          longitude: lng,
          address,
        });
      } catch {
        await api.admin.updateLocation(pickingForCar.id, {
          latitude: lat,
          longitude: lng,
          location_name: address,
        });
      }
      toast(`Parking location saved for ${pickingForCar.carName || pickingForCar.car_name}`, 'success');
      setPickingForCar(null);
      loadParkingCars();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // Filter list
  const filteredVehicles = vehicles.filter((v) => {
    if (filter === 'active') return v.bookingStatus === 'confirmed';
    if (filter === 'overdue') return v.isOverdue;
    if (filter === 'returned') return v.bookingStatus === 'completed';
    return true;
  });

  const mapCenter = selectedVehicle?.tracking?.currentLocation?.coordinates
    ? [selectedVehicle.tracking.currentLocation.coordinates[1], selectedVehicle.tracking.currentLocation.coordinates[0]]
    : [23.8103, 90.4125];

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col gap-4 rounded-2xl bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between border border-dark/10">
        <div>
          <div className="flex items-center gap-2">
            <Navigation className="h-6 w-6 text-dark" />
            <h1 className="font-head text-2xl font-bold text-dark">Live GPS Vehicle Tracking (Simulation)</h1>
            <span className="rounded-full bg-amber-100 px-3 py-0.5 text-xs font-bold text-amber-800 uppercase tracking-wide">
              Demo / Simulated
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-500">
            Monitor real-time simulated movements, route history, overdue rentals, and parking locations.
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            ['all', 'All Rentals'],
            ['active', 'Active (On Route)'],
            ['overdue', 'Overdue ⚠️'],
            ['returned', 'Returned'],
            ['parking', 'Parking Spots 🅿️']
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
                filter === id
                  ? 'bg-dark text-cream shadow-sm'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {pickingForCar && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 text-sm text-blue-900 flex items-center justify-between animate-pulse">
          <div>
            <strong>Click anywhere on the map</strong> to set parking location for <strong>{pickingForCar.carName || pickingForCar.car_name}</strong>.
          </div>
          <button
            onClick={() => setPickingForCar(null)}
            className="rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-700"
          >
            Cancel Picker
          </button>
        </div>
      )}

      {/* Main Grid: Left Map + Right Vehicle Detail Panel */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: Map Section */}
        <div className="relative h-[620px] rounded-2xl overflow-hidden border border-dark/15 shadow-sm lg:col-span-2 bg-slate-100">
          <MapContainer
            center={mapCenter}
            zoom={12}
            scrollWheelZoom={true}
            className="h-full w-full z-0"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapCenterController center={mapCenter} zoom={13} triggerKey={`${selectedRentalId}-${filter}`} />
            <MapClickPicker onLocationPicked={handleMapClickForParking} />

            {/* Historical route polyline */}
            {showHistory && historyPoints.length > 1 && (
              <Polyline
                positions={historyPoints}
                pathOptions={{ color: '#2563eb', weight: 5, dashArray: '8, 8', opacity: 0.8 }}
              />
            )}

            {/* Active Moving Vehicle Markers */}
            {filter !== 'parking' &&
              filteredVehicles.map((v) => {
                const coords = v.tracking?.currentLocation?.coordinates;
                if (!coords) return null;
                const lat = coords[1];
                const lng = coords[0];
                const isSelected = v.rentalId === selectedRentalId;

                return (
                  <Marker
                    key={v.rentalId}
                    position={[lat, lng]}
                    icon={createCarIcon(v.isOverdue, isSelected)}
                    eventHandlers={{
                      click: () => setSelectedRentalId(v.rentalId)
                    }}
                  >
                    <Popup>
                      <div className="p-1 space-y-1.5 text-xs font-sans max-w-[210px]">
                        <img
                          src={v.carImage || FALLBACK_IMAGE}
                          alt={v.carName}
                          className="w-full h-24 object-cover rounded-md border border-gray-200"
                          onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = FALLBACK_IMAGE; }}
                        />
                        <div className="font-bold text-sm text-dark">{v.carName}</div>
                        <div><strong>Customer:</strong> {v.userName}</div>
                        <div><strong>Route:</strong> {v.route}</div>
                        <div><strong>Speed:</strong> {v.tracking?.speedKmH || 0} km/h</div>
                        <div><strong>Distance:</strong> {v.tracking?.distanceCoveredKm || 0} km</div>
                        {v.isOverdue && (
                          <div className="text-red-600 font-bold">⚠️ OVERDUE RENTAL</div>
                        )}
                      </div>
                    </Popup>
                  </Marker>
                );
              })}

            {/* Static Parking Markers */}
            {(filter === 'parking' || filter === 'all') &&
              parkingCars.map((c) => {
                const coords = c.parking?.location?.coordinates || [90.4125, 23.8103];
                return (
                  <Marker
                    key={'parking-' + c.id}
                    position={[coords[1], coords[0]]}
                    icon={createParkingIcon()}
                  >
                    <Popup>
                      <div className="p-1 text-xs max-w-[200px] space-y-1">
                        <img
                          src={c.carImage || FALLBACK_IMAGE}
                          alt={c.carName || c.car_name}
                          className="w-full h-20 object-cover rounded border border-gray-200"
                          onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = FALLBACK_IMAGE; }}
                        />
                        <div className="font-bold text-dark">{c.car_name} (Parking)</div>
                        <div>{c.parking?.address}</div>
                        <div className="mt-1">
                          <button
                            onClick={() => setPickingForCar(c)}
                            className="rounded bg-blue-600 text-white px-2 py-0.5 text-[10px]"
                          >
                            Reposition On Map
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}
          </MapContainer>

          {/* Map floating controls */}
          <div className="absolute top-4 right-4 z-[400] flex flex-col gap-2 bg-white/95 backdrop-blur p-2 rounded-xl shadow-lg border border-dark/10">
            <div className="text-[11px] font-bold text-gray-500 uppercase px-1">Simulation Speed</div>
            <div className="flex gap-1">
              {[1, 2, 5].map((s) => (
                <button
                  key={s}
                  onClick={() => handleSpeedChange(s)}
                  className={`px-3 py-1 text-xs font-bold rounded-lg transition ${
                    speed === s ? 'bg-dark text-white' : 'bg-gray-100 hover:bg-gray-200 text-dark'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>

            <div className="mt-1 pt-1 border-t border-gray-200">
              <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showHistory}
                  onChange={(e) => setShowHistory(e.target.checked)}
                  className="rounded text-dark focus:ring-sage"
                />
                Show Breadcrumbs
              </label>
            </div>
          </div>
        </div>

        {/* Right Panel: Selected Vehicle Details & Live Telemetry */}
        <div className="space-y-4">
          {selectedVehicle ? (
            <div className="rounded-2xl border border-dark/15 bg-white p-5 shadow-sm space-y-5">
              {/* Car title & Overdue alert */}
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="font-head text-xl font-bold text-dark">{selectedVehicle.carName}</h2>
                    <p className="text-xs text-muted">Rental #{selectedVehicle.rentalId} • {selectedVehicle.model}</p>
                  </div>
                  {selectedVehicle.isOverdue ? (
                    <span className="flex items-center gap-1 rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-700 animate-pulse">
                      <AlertTriangle className="h-3.5 w-3.5" /> OVERDUE
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" /> On Time
                    </span>
                  )}
                </div>
              </div>

              {/* Car Image Preview */}
              <div className="relative h-44 w-full overflow-hidden rounded-xl border border-dark/10 bg-slate-50 shadow-inner">
                <img
                  src={selectedVehicle.carImage || FALLBACK_IMAGE}
                  alt={selectedVehicle.carName}
                  className="h-full w-full object-cover object-center transition-transform hover:scale-105 duration-300"
                  onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = FALLBACK_IMAGE; }}
                />
                <div className="absolute bottom-2 left-2 rounded-md bg-dark/80 px-2.5 py-1 text-[11px] font-medium text-cream backdrop-blur-sm">
                  {selectedVehicle.model} • {selectedVehicle.route}
                </div>
              </div>

              {/* Telemetry Cards */}
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-warm/30 p-3 border border-dark/10">
                  <div className="flex items-center gap-1.5 text-xs text-muted mb-1">
                    <Gauge className="h-3.5 w-3.5 text-dark" /> Speed
                  </div>
                  <div className="font-head text-lg font-bold text-dark">
                    {selectedVehicle.tracking?.speedKmH || 0} <span className="text-xs font-normal">km/h</span>
                  </div>
                </div>

                <div className="rounded-xl bg-warm/30 p-3 border border-dark/10">
                  <div className="flex items-center gap-1.5 text-xs text-muted mb-1">
                    <Compass className="h-3.5 w-3.5 text-dark" /> Distance
                  </div>
                  <div className="font-head text-lg font-bold text-dark">
                    {selectedVehicle.tracking?.distanceCoveredKm || 0} <span className="text-xs font-normal">km</span>
                  </div>
                </div>
              </div>

              {/* Location details */}
              <div className="space-y-2 text-xs">
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-dark">Current Location:</div>
                    <div className="text-gray-600 font-medium">
                      {selectedVehicle.tracking?.locationName || 'Calculating GPS fix...'}
                    </div>
                    {selectedVehicle.tracking?.currentLocation?.coordinates && (
                      <div className="text-gray-400 text-[11px] font-mono">
                        {selectedVehicle.tracking.currentLocation.coordinates[1].toFixed(5)}°N,{' '}
                        {selectedVehicle.tracking.currentLocation.coordinates[0].toFixed(5)}°E
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-blue-700 shrink-0" />
                  <div>
                    <span className="text-gray-500">Last Ping: </span>
                    <span className="font-medium text-dark">
                      {selectedVehicle.tracking?.lastUpdated
                        ? new Date(selectedVehicle.tracking.lastUpdated).toLocaleTimeString()
                        : 'Never'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-purple-700 shrink-0" />
                  <div>
                    <span className="text-gray-500">Expected Return: </span>
                    <span className="font-medium text-dark">
                      {new Date(selectedVehicle.expectedReturnTime).toLocaleDateString()}{' '}
                      {new Date(selectedVehicle.expectedReturnTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>

                <div className="border-t border-gray-100 pt-2">
                  <span className="text-gray-500">Customer: </span>
                  <span className="font-semibold text-dark">{selectedVehicle.userName}</span>{' '}
                  <span className="text-gray-400">({selectedVehicle.userEmail})</span>
                </div>
              </div>

              {/* Simulation Action Controls */}
              <div className="pt-2 border-t border-dark/10 space-y-2">
                <div className="text-xs font-bold text-gray-500 uppercase">Simulation Controls</div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    onClick={() => handleStart(selectedVehicle.rentalId)}
                    className="btn btn-sm bg-emerald-600 text-white hover:bg-emerald-700 inline-flex items-center justify-center gap-1"
                  >
                    <Play className="h-3 w-3" /> Start
                  </button>
                  <button
                    onClick={() => handlePause(selectedVehicle.rentalId)}
                    className="btn btn-sm bg-amber-500 text-white hover:bg-amber-600 inline-flex items-center justify-center gap-1"
                  >
                    <Pause className="h-3 w-3" /> Pause
                  </button>
                  <button
                    onClick={() => handleStop(selectedVehicle.rentalId)}
                    className="btn btn-sm bg-red-600 text-white hover:bg-red-700 inline-flex items-center justify-center gap-1"
                  >
                    <RotateCcw className="h-3 w-3" /> Stop
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-dark/20 bg-white p-8 text-center text-muted">
              <CarIcon className="mx-auto h-8 w-8 mb-2 opacity-50" />
              <p>Select a vehicle to view live telemetry and control simulation.</p>
            </div>
          )}

          {/* Quick Vehicle Fleet List */}
          <div className="rounded-2xl border border-dark/15 bg-white p-4 shadow-sm">
            <h3 className="font-head text-base font-bold text-dark mb-3">Tracked Fleet ({filteredVehicles.length})</h3>
            <div className="max-h-[220px] overflow-y-auto divide-y divide-gray-100 space-y-1">
              {filteredVehicles.map((v) => (
                <div
                  key={v.rentalId}
                  onClick={() => setSelectedRentalId(v.rentalId)}
                  className={`p-2.5 rounded-xl cursor-pointer flex items-center justify-between text-xs transition ${
                    v.rentalId === selectedRentalId
                      ? 'bg-warm/50 font-bold border border-dark/20 shadow-sm'
                      : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={v.carImage || FALLBACK_IMAGE}
                      alt={v.carName}
                      className="w-10 h-8 rounded-lg object-cover border border-dark/10 shrink-0"
                      onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = FALLBACK_IMAGE; }}
                    />
                    <div className="truncate">
                      <div className="text-dark font-semibold truncate">{v.carName}</div>
                      <div className="text-gray-400 text-[11px] truncate">{v.route}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-2">
                    {v.isOverdue ? (
                      <span className="text-red-600 font-bold">Overdue</span>
                    ) : (
                      <span className="text-emerald-700 font-medium">{v.bookingStatus}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
