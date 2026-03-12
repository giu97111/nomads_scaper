'use client';

import { useEffect, useRef, useCallback } from 'react';
import mapboxgl from 'mapbox-gl';
import MapboxGeocoder from '@mapbox/mapbox-gl-geocoder';
import type { City } from '../lib/types';
import 'mapbox-gl/dist/mapbox-gl.css';
import '@mapbox/mapbox-gl-geocoder/lib/mapbox-gl-geocoder.css';

interface Props {
  onCitySelect: (city: City) => void;
  selectedCity: City | null;
}

export default function MapPicker({ onCitySelect, selectedCity }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef       = useRef<mapboxgl.Map | null>(null);
  const markerRef    = useRef<mapboxgl.Marker | null>(null);

  const placeMarker = useCallback((lat: number, lng: number, name: string) => {
    if (!mapRef.current) return;

    markerRef.current?.remove();

    const el = document.createElement('div');
    el.className = 'city-marker';
    el.style.cssText = `
      width:16px; height:16px; border-radius:50%;
      background:#9BA696; border:3px solid #fff;
      box-shadow:0 0 0 2px #9BA696, 0 4px 12px rgba(0,0,0,0.5);
    `;

    const popup = new mapboxgl.Popup({ offset: 20, closeButton: false })
      .setHTML(`<strong style="color:#9BA696">${name}</strong>`);

    markerRef.current = new mapboxgl.Marker({ element: el })
      .setLngLat([lng, lat])
      .setPopup(popup)
      .addTo(mapRef.current);

    popup.addTo(mapRef.current);
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';
    if (!token) {
      console.warn('NEXT_PUBLIC_MAPBOX_TOKEN non configurato – mappa disabilitata');
      return;
    }

    mapboxgl.accessToken = token;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: [-15.43, 28.12],
      zoom: 11,
      attributionControl: false,
    });

    mapRef.current = map;

    const geocoder = new MapboxGeocoder({
      accessToken: token,
      mapboxgl,
      types: 'place,locality,region',
      placeholder: 'Cerca città...',
      language: 'it',
      marker: false,
    });

    map.addControl(geocoder, 'top-left');

    geocoder.on('error', (e: { error?: Error }) => {
      console.warn('Geocoder:', e?.error?.message || 'Errore di ricerca');
    });

    geocoder.on('result', (e: { result: { center: [number, number]; place_name: string } }) => {
      const [lng, lat] = e.result.center;
      const name = e.result.place_name.split(',')[0].trim();

      onCitySelect({ name, lat, lng });
      placeMarker(lat, lng, name);

      map.flyTo({ center: [lng, lat], zoom: 12, duration: 1200 });
    });

    map.on('click', (ev: { lngLat: { lat: number; lng: number } }) => {
      const { lat, lng } = ev.lngLat;
      const name = 'Posizione selezionata';
      onCitySelect({ name, lat, lng });
      placeMarker(lat, lng, name);
    });

    if (selectedCity) {
      placeMarker(selectedCity.lat, selectedCity.lng, selectedCity.name);
      map.flyTo({ center: [selectedCity.lng, selectedCity.lat], zoom: 12 });
    }

    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      className="w-full h-full rounded-2xl overflow-hidden"
      style={{ minHeight: 0 }}
    />
  );
}
