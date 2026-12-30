import { useEffect, useId, useMemo, useState } from 'react';
import type { GeoPoint } from '@shared/types';
import { isGeoPoint } from '@shared/geo';
import GeoMap from './GeoMap';

export function pointLabel(point: GeoPoint): string {
  return `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
}

export default function GeoPointPicker({ value, onChange, label = 'Ваша точка', disabled = false }: {
  value: GeoPoint | null;
  onChange: (point: GeoPoint | null) => void;
  label?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [latitude, setLatitude] = useState(value ? String(value.lat) : '');
  const [longitude, setLongitude] = useState(value ? String(value.lng) : '');
  useEffect(() => {
    if (!value) return;
    setLatitude(String(value.lat));
    setLongitude(String(value.lng));
  }, [value?.lat, value?.lng]);
  const coordinatePoint = { lat: Number(latitude.trim().replace(',', '.')), lng: Number(longitude.trim().replace(',', '.')) };
  const coordinatesValid = latitude.trim() !== '' && longitude.trim() !== '' && isGeoPoint(coordinatePoint);
  const markers = useMemo(() => value ? [{ id: 'selection', point: value, label, badge: '●' }] : [], [value, label]);

  return <div className="geo-picker space-y-3">
    <p className="text-sm">Нажмите на карту, чтобы поставить точку. До подтверждения её можно менять.</p>
    <GeoMap markers={markers} onPick={disabled ? undefined : onChange} label={`Карта: ${label}`} />
    <fieldset className="geo-coordinates" disabled={disabled}>
      <legend>Ввод координат без карты</legend>
      <div className="geo-coordinate-fields">
        <label htmlFor={`${id}-lat`}>Широта (−90…90)
          <input id={`${id}-lat`} className="input-field" type="text" inputMode="decimal" autoComplete="off" value={latitude}
            onChange={event => { setLatitude(event.target.value); onChange(null); }} />
        </label>
        <label htmlFor={`${id}-lng`}>Долгота (−180…180)
          <input id={`${id}-lng`} className="input-field" type="text" inputMode="decimal" autoComplete="off" value={longitude}
            onChange={event => { setLongitude(event.target.value); onChange(null); }} />
        </label>
      </div>
      <button type="button" className="btn-ghost text-sm" disabled={!coordinatesValid} onClick={() => onChange(coordinatePoint)}>Установить точку по координатам</button>
      {!coordinatesValid && (latitude || longitude) && <p className="text-sm">Введите обе координаты в указанных пределах. Можно использовать точку или запятую.</p>}
    </fieldset>
    <p className="geo-selection" role="status">{value ? `${label}: ${pointLabel(value)}` : 'Точка не выбрана.'}</p>
  </div>;
}