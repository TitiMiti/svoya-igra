import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { GeoPoint } from '@shared/types';
import 'leaflet/dist/leaflet.css';
import './geo.css';

export interface GeoMapMarker {
  id: string;
  point: GeoPoint;
  label: string;
  badge: string;
  kind?: 'target' | 'winner' | 'guess';
}

export default function GeoMap({ markers, onPick, fitMarkers = false, label = 'Карта мира' }: {
  markers: GeoMapMarker[];
  onPick?: (point: GeoPoint) => void;
  fitMarkers?: boolean;
  label?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markerLayer = useRef<L.LayerGroup | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const pick = useRef(onPick); pick.current = onPick;
  const [tileError, setTileError] = useState(false);
  const [tileLoading, setTileLoading] = useState(true);
  const [offline, setOffline] = useState(!navigator.onLine);

  useEffect(() => {
    if (!container.current) return;
    const world = L.map(container.current, {
      center: [20, 0], zoom: 2, minZoom: 1, maxZoom: 18,
      scrollWheelZoom: false, zoomControl: false,
      maxBounds: [[-85.051129, -180], [85.051129, 180]], maxBoundsViscosity: 1,
    });
    map.current = world;
    L.control.zoom({ zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(world);
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      minZoom: 1, maxZoom: 18, noWrap: true, updateWhenIdle: true, keepBuffer: 0,
    }).addTo(world);
    tiles.current = layer;
    layer.on('loading', () => setTileLoading(true));
    layer.on('load', () => setTileLoading(false));
    layer.on('tileerror', () => { setTileLoading(false); setTileError(true); });
    markerLayer.current = L.layerGroup().addTo(world);
    world.on('click', event => {
      const lng = ((event.latlng.lng + 180) % 360 + 360) % 360 - 180;
      pick.current?.({ lat: Number(Math.max(-90, Math.min(90, event.latlng.lat)).toFixed(6)), lng: Number(lng.toFixed(6)) });
    });
    const resized = new ResizeObserver(() => world.invalidateSize({ pan: false }));
    resized.observe(container.current);
    function connectionChanged() { setOffline(!navigator.onLine); }
    window.addEventListener('online', connectionChanged);
    window.addEventListener('offline', connectionChanged);
    return () => {
      resized.disconnect();
      window.removeEventListener('online', connectionChanged);
      window.removeEventListener('offline', connectionChanged);
      world.remove();
      map.current = null;
      markerLayer.current = null;
      tiles.current = null;
    };
  }, []);

  useEffect(() => {
    if (!map.current || !markerLayer.current) return;
    markerLayer.current.clearLayers();
    for (const marker of markers) {
      const badge = document.createElement('span');
      badge.className = `geo-marker-badge geo-marker-${marker.kind ?? 'guess'}`;
      badge.textContent = marker.badge;
      const tooltip = document.createElement('span');
      tooltip.textContent = marker.label;
      L.marker([marker.point.lat, marker.point.lng], {
        icon: L.divIcon({ html: badge, className: 'geo-marker', iconSize: [30, 30], iconAnchor: [15, 15] }),
        title: marker.label, keyboard: true,
      }).bindTooltip(tooltip).addTo(markerLayer.current);
    }
    if (fitMarkers && markers.length) {
      map.current.fitBounds(L.latLngBounds(markers.map(marker => [marker.point.lat, marker.point.lng])), {
        padding: [30, 30], maxZoom: 6, animate: false,
      });
    }
  }, [markers, fitMarkers]);

  return <div className="geo-map-frame">
    <div ref={container} className={`geo-map ${onPick ? 'geo-map-editable' : ''}`} role="region" aria-label={label} />
    {tileLoading && !tileError && !offline && <p className="geo-map-note" role="status">Загружаем карту…</p>}
    <p className="geo-map-note">Карта OpenStreetMap требует интернета. Координаты доступны и без карты.</p>
    {(offline || tileError) && <div className="geo-map-error" role="status">
      <p>{offline ? 'Нет подключения к интернету.' : 'Не удалось загрузить часть карты.'} Используйте координаты ниже или повторите загрузку.</p>
      <button type="button" className="btn-ghost text-sm" disabled={offline} onClick={() => { setTileError(false); setTileLoading(true); tiles.current?.redraw(); }}>Повторить загрузку карты</button>
    </div>}
  </div>;
}