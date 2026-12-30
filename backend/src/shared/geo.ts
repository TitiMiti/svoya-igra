import type { GeoPoint } from './types.js';

export const GEO_TIE_TOLERANCE_METERS = 1;

export function isGeoPoint(value: unknown): value is GeoPoint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const point = value as Record<string, unknown>;
  return typeof point.lat === 'number' && Number.isFinite(point.lat) && point.lat >= -90 && point.lat <= 90 &&
    typeof point.lng === 'number' && Number.isFinite(point.lng) && point.lng >= -180 && point.lng <= 180;
}

/** WGS84 positions, mean Earth radius; stable across the date line and poles. */
export function geoDistanceMeters(a: GeoPoint, b: GeoPoint): number {
  const radians = (value: number) => value * Math.PI / 180;
  const latitude = radians(b.lat - a.lat);
  const longitude = radians(b.lng - a.lng);
  const h = Math.sin(latitude / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(longitude / 2) ** 2;
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(Math.max(0, Math.min(1, h))), Math.sqrt(Math.max(0, 1 - h)));
}