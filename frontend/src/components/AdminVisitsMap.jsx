import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  formatKarachiTime,
  getPatientInitials,
  getServiceCategoryLabel,
  isLongTermVisit,
  selectMapProvider,
} from '../utils/adminOverviewHelpers';

const DEFAULT_CENTER = { lat: 30.3753, lng: 69.3451 };
const DEFAULT_ZOOM = 5;

function createPopupElement(visit) {
  const wrap = document.createElement('div');
  wrap.style.fontFamily = 'Inter, sans-serif';
  wrap.style.fontSize = '12px';
  wrap.style.lineHeight = '1.45';
  wrap.style.color = '#111827';
  wrap.style.minWidth = '180px';

  const rows = [
    ['Staff', visit.staff_name || 'Unassigned'],
    ['Patient', getPatientInitials(visit)],
    ['Visit type', getServiceCategoryLabel(visit)],
    ['Start time', formatKarachiTime(visit.actual_start_time || visit.scheduled_time)],
  ];

  rows.forEach(([label, val]) => {
    const line = document.createElement('div');
    const lbl = document.createElement('strong');
    lbl.textContent = `${label}: `;
    const txt = document.createElement('span');
    txt.textContent = val;
    line.appendChild(lbl);
    line.appendChild(txt);
    wrap.appendChild(line);
  });

  return wrap;
}

function getVisitCoords(visit) {
  const rawLat = visit.current_latitude ?? visit.patient_lat;
  const rawLng = visit.current_longitude ?? visit.patient_lng;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return null;
  }
  return { lat, lng };
}

function loadGoogleMapsScript(apiKey) {
  return new Promise((resolve, reject) => {
    if (window.google?.maps) {
      resolve(window.google.maps);
      return;
    }
    const existing = document.getElementById('google-maps-sdk-script');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google?.maps));
      existing.addEventListener('error', () => reject(new Error('Google Maps failed to load')));
      return;
    }
    window.gm_authFailure = () => reject(new Error('Google Maps authentication failed'));
    const script = document.createElement('script');
    script.id = 'google-maps-sdk-script';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.maps) {
        resolve(window.google.maps);
      } else {
        reject(new Error('Google Maps object missing'));
      }
    };
    script.onerror = () => reject(new Error('Google Maps script failed to load'));
    document.head.appendChild(script);
  });
}

export default function AdminVisitsMap({
  liveVisits = [],
  loading = false,
  error = '',
  onOpenLiveTracking,
}) {
  const containerRef = useRef(null);
  const leafletMapRef = useRef(null);
  const leafletLayerRef = useRef(null);

  const googleKey = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [googleFailed, setGoogleFailed] = useState(false);
  const provider = selectMapProvider(googleKey, googleFailed);

  const mappableVisits = useMemo(
    () =>
      liveVisits
        .map((v) => ({ visit: v, coords: getVisitCoords(v) }))
        .filter((entry) => entry.coords !== null),
    [liveVisits],
  );

  // Google Maps rendering when VITE_GOOGLE_MAPS_API_KEY is configured and loads cleanly
  useEffect(() => {
    if (provider !== 'google' || !containerRef.current) return undefined;

    let cancelled = false;
    loadGoogleMapsScript(googleKey)
      .then((maps) => {
        if (cancelled || !containerRef.current) return;
        const map = new maps.Map(containerRef.current, {
          center: mappableVisits[0]?.coords || DEFAULT_CENTER,
          zoom: mappableVisits.length > 0 ? 12 : DEFAULT_ZOOM,
          mapTypeControl: false,
          streetViewControl: false,
        });
        const infoWindow = new maps.InfoWindow();
        const bounds = new maps.LatLngBounds();

        mappableVisits.forEach(({ visit, coords }) => {
          const longTerm = isLongTermVisit(visit);
          // Distinct marker geometry & color for Long term vs Short term service
          const icon = longTerm
            ? {
                path: 'M 0,-8 L 8,0 L 0,8 L -8,0 Z', // Diamond
                fillColor: '#1e3a8a',
                fillOpacity: 1,
                strokeColor: '#ffffff',
                strokeWeight: 2,
                scale: 1.2,
              }
            : {
                path: maps.SymbolPath.CIRCLE,
                fillColor: '#0f766e',
                fillOpacity: 1,
                strokeColor: '#ffffff',
                strokeWeight: 2,
                scale: 8,
              };

          const marker = new maps.Marker({
            position: coords,
            map,
            icon,
            title: `${visit.staff_name || 'Staff'} (${getPatientInitials(visit)})`,
          });
          bounds.extend(coords);
          marker.addListener('click', () => {
            infoWindow.setContent(createPopupElement(visit));
            infoWindow.open({ anchor: marker, map });
          });
        });

        if (mappableVisits.length > 1) {
          map.fitBounds(bounds);
        }
      })
      .catch(() => {
        if (!cancelled) setGoogleFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [provider, googleKey, mappableVisits]);

  // Leaflet / OpenStreetMap fallback rendering
  useEffect(() => {
    if (provider !== 'leaflet' || !containerRef.current) return;

    if (!leafletMapRef.current) {
      const map = L.map(containerRef.current, {
        center: [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng],
        zoom: DEFAULT_ZOOM,
        zoomControl: true,
        attributionControl: false,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(map);
      leafletLayerRef.current = L.layerGroup().addTo(map);
      leafletMapRef.current = map;
    }

    const map = leafletMapRef.current;
    const layerGroup = leafletLayerRef.current;
    layerGroup.clearLayers();

    const bounds = [];
    mappableVisits.forEach(({ visit, coords }) => {
      const longTerm = isLongTermVisit(visit);
      const markerNode = document.createElement('div');
      markerNode.style.width = '18px';
      markerNode.style.height = '18px';
      markerNode.style.border = '2px solid #ffffff';
      markerNode.style.backgroundColor = longTerm ? '#1e3a8a' : '#0f766e';
      markerNode.style.borderRadius = longTerm ? '3px' : '50%';
      markerNode.style.transform = longTerm ? 'rotate(45deg)' : 'none';

      const icon = L.divIcon({
        className: 'admin-overview-map-pin',
        html: markerNode.outerHTML,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });

      const marker = L.marker([coords.lat, coords.lng], { icon });
      marker.bindPopup(createPopupElement(visit));
      marker.addTo(layerGroup);
      bounds.push([coords.lat, coords.lng]);
    });

    if (bounds.length === 0) {
      map.setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], DEFAULT_ZOOM);
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 13);
    } else if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });
    }
  }, [provider, mappableVisits]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        leafletLayerRef.current = null;
      }
    };
  }, []);

  const providerNote =
    provider === 'google'
      ? 'Google Maps'
      : googleFailed
      ? 'OpenStreetMap / Leaflet (fallback after Google Maps load failure)'
      : 'OpenStreetMap / Leaflet (VITE_GOOGLE_MAPS_API_KEY not configured)';

  const isMapClickable = typeof onOpenLiveTracking === 'function';
  const handleMapCardKeyDown = (e) => {
    if (!isMapClickable) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpenLiveTracking();
    }
  };

  return (
    <div
      className={isMapClickable ? 'admin-report-box admin-report-box--clickable' : undefined}
      role={isMapClickable ? 'button' : undefined}
      tabIndex={isMapClickable ? 0 : undefined}
      onClick={isMapClickable ? onOpenLiveTracking : undefined}
      onKeyDown={handleMapCardKeyDown}
      style={{
        background: '#ffffff',
        border: '1px solid #e5e7eb',
        borderTop: isMapClickable ? '3px solid var(--primary, #6D28D9)' : '1px solid #e5e7eb',
        borderRadius: 8,
        padding: 16,
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        cursor: isMapClickable ? 'pointer' : undefined,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ fontSize: '0.72rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6b7280' }}>
            Live Field Operations Map
          </div>
          <div style={{ fontSize: '0.82rem', color: '#374151', marginTop: 2 }}>
            Active visits shown: <strong>{mappableVisits.length}</strong> · Provider: {providerNote}
          </div>
        </div>

        {/* Marker legend + View affordance */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: '0.78rem', color: '#374151', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 11,
                height: 11,
                backgroundColor: '#1e3a8a',
                display: 'inline-block',
                transform: 'rotate(45deg)',
                borderRadius: 2,
              }}
            />
            Long term
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 11,
                height: 11,
                backgroundColor: '#0f766e',
                display: 'inline-block',
                borderRadius: '50%',
              }}
            />
            Short term service
          </span>
          {isMapClickable && (
            <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--primary, #6D28D9)', whiteSpace: 'nowrap' }}>
              View Live Tracking →
            </span>
          )}
        </div>
      </div>

      <div
        onClick={(e) => {
          if (e.target.closest('.leaflet-control-container') || e.target.closest('.leaflet-popup')) {
            e.stopPropagation();
          }
        }}
        style={{ position: 'relative', height: 380, border: '1px solid #e5e7eb', borderRadius: 6, overflow: 'hidden' }}
      >
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
        {!error && !loading && mappableVisits.length === 0 && (
          <div
            style={{
              position: 'absolute',
              top: 12,
              left: 52,
              zIndex: 450,
              background: '#ffffff',
              border: '1px solid #e5e7eb',
              borderRadius: 6,
              padding: '6px 10px',
              fontSize: '0.78rem',
              color: '#4b5563',
            }}
          >
            No active visits with GPS coordinates right now.
          </div>
        )}
      </div>

      {error && (
        <div style={{ marginTop: 8, fontSize: '0.78rem', color: '#6b7280' }}>
          Live visit positions: Not available
        </div>
      )}
    </div>
  );
}
