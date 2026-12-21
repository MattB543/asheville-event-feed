'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/** One spot on the map, with every truck that's there that day */
export interface MapPoint {
  lat: number;
  lng: number;
  name: string;
  directionsUrl: string;
  /** False when all its trucks are just at their usual spot */
  hasStop: boolean;
  /** A rare truck is visiting */
  rare: boolean;
  trucks: { name: string; hours: string; serves: string | null }[];
}

/** The middle of the city's pins: at zoom 12 a phone shows Diatribe in the west to Highland in the east */
const ASHEVILLE: L.LatLngTuple = [35.587, -82.552];
const TRUCK_ICON =
  '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';

const STAR_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z"/></svg>';

/** Built from text nodes, never HTML: the names come from other people's calendars. */
function popupContent(point: MapPoint): HTMLElement {
  const root = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = point.name;
  const list = document.createElement('ul');
  for (const truck of point.trucks) {
    const item = document.createElement('li');
    item.textContent = `${truck.name}: ${truck.hours}`;
    if (truck.serves) {
      const serves = document.createElement('small');
      serves.textContent = truck.serves;
      item.append(serves);
    }
    list.append(item);
  }
  const link = document.createElement('a');
  link.href = point.directionsUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Directions';
  link.style.cssText = 'display:inline-block;margin-top:8px;font-weight:600';
  root.append(title, list, link);
  return root;
}

/** Leaflet needs the browser, so this is only ever loaded through next/dynamic with `ssr: false`. */
export default function TruckMap({ points }: { points: MapPoint[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  // The page works its pins out again every minute. Only different ones may move the map.
  const pointsJson = JSON.stringify(points);

  useEffect(() => {
    const map = L.map(boxRef.current!, {
      // The page keeps the mouse wheel and one-finger swipes. Two fingers still move and zoom the
      // map: with dragging off, Leaflet's own CSS leaves a single finger to the browser.
      scrollWheelZoom: false,
      dragging: !window.matchMedia('(pointer: coarse)').matches,
      zoomAnimation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const points = JSON.parse(pointsJson) as MapPoint[];
    // Fitting every pin would shrink the city to a blur, so that's only for days with none in it
    map.setView(ASHEVILLE, 12, { animate: false });
    const spots = points.map(({ lat, lng }): L.LatLngTuple => [lat, lng]);
    if (!spots.some((pin) => map.getBounds().contains(pin))) {
      map.fitBounds(L.latLngBounds(spots), {
        padding: [28, 28],
        maxZoom: 14,
        animate: false,
      });
    }
    const markers = points.map((point) => {
      const kind = point.rare ? 'rare' : point.hasStop ? 'stop' : 'spot';
      const size = { rare: 38, stop: 32, spot: 24 }[kind];
      const count = point.trucks.length;
      const label = `${point.name}: ${point.trucks.map((truck) => truck.name).join(', ')}`;
      const marker = L.marker([point.lat, point.lng], {
        title: label,
        zIndexOffset: { rare: 2000, stop: 1000, spot: 0 }[kind],
        icon: L.divIcon({
          className: `truck-pin truck-pin-${kind}`,
          iconSize: [size, size],
          html: `<span>${point.rare ? STAR_ICON : count > 1 ? count : point.hasStop ? TRUCK_ICON : ''}</span>`,
        }),
      })
        .bindPopup(popupContent(point), { maxWidth: 240, closeButton: true })
        .addTo(map);
      marker.getElement()?.setAttribute('aria-label', label);
      // The popup sits after every pin in the page, so a keyboard has to be taken there and back
      marker.on('popupopen', ({ popup }) => {
        const element = popup.getElement()!;
        element.onkeydown = (event) => {
          if (event.key === 'Escape') marker.closePopup();
        };
        const content = element.querySelector<HTMLElement>('.leaflet-popup-content')!;
        content.tabIndex = -1;
        content.focus({ preventScroll: true });
      });
      marker.on('popupclose', ({ popup }) => {
        if (popup.getElement()?.contains(document.activeElement)) {
          marker.getElement()?.focus({ preventScroll: true });
        }
      });
      return marker;
    });
    return () => markers.forEach((marker) => marker.remove());
  }, [pointsJson]);

  return (
    <div ref={boxRef} role="region" aria-label="Map of the day's food trucks" className="h-full" />
  );
}
