"use client";
import "leaflet/dist/leaflet.css";
import type { Circle, Map as LMap, Marker } from "leaflet";
import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "@/components/ui";

// Find a place by address, then fine-tune the pin on the map (OpenStreetMap tiles; Nominatim search).
// shortcut: the browser calls Nominatim directly (its fair-use limit is about 1 search a second, which a person typing
// addresses stays under). Move it behind our API, or to a paid geocoder, if many organisations start using it.
type Hit = { display_name: string; lat: string; lon: string };
const INDIA: [number, number] = [11.0, 78.5]; // Tamil Nadu, where the current clients are

export function MapPicker({ lat, lng, radius, onPick }: { lat: number | null; lng: number | null; radius: number; onPick: (lat: number, lng: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const ring = useRef<Circle | null>(null);
  const place = useRef<((lat: number, lng: number) => void) | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Leaflet touches window, so it loads only in the browser.
  useEffect(() => {
    let gone = false;
    import("leaflet").then((L) => {
      if (gone || !box.current || map.current) return;
      const m = L.map(box.current, { zoomControl: true }).setView(lat != null && lng != null ? [lat, lng] : INDIA, lat != null ? 17 : 6);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      }).addTo(m);
      const icon = L.divIcon({ className: "map-pin", html: "<span></span>", iconSize: [28, 28], iconAnchor: [14, 28] });
      place.current = (la: number, ln: number) => {
        if (!pin.current) {
          pin.current = L.marker([la, ln], { icon, draggable: true, keyboard: true, title: "Drag to move" }).addTo(m);
          pin.current.on("dragend", () => {
            const p = pin.current!.getLatLng();
            pick.current(p.lat, p.lng);
          });
          ring.current = L.circle([la, ln], { radius, className: "map-ring", weight: 2, fillOpacity: 0.12 }).addTo(m);
        } else {
          pin.current.setLatLng([la, ln]);
        }
      };
      if (lat != null && lng != null) place.current(lat, lng);
      m.on("click", (e) => pick.current(e.latlng.lat, e.latlng.lng));
      map.current = m;
      // The modal animates open; let Leaflet measure the box once it has its size.
      setTimeout(() => m.invalidateSize(), 250);
    });
    return () => {
      gone = true;
      map.current?.remove();
      map.current = pin.current = ring.current = place.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the pin and ring on the typed or picked point, and the ring at the radius.
  useEffect(() => {
    if (!map.current || lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return;
    place.current?.(lat, lng);
    ring.current?.setLatLng([lat, lng]);
  }, [lat, lng]);
  useEffect(() => {
    if (radius >= 1) ring.current?.setRadius(radius);
  }, [radius]);

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&q=${encodeURIComponent(q.trim())}`, {
        headers: { "Accept-Language": "en" },
      });
      if (!r.ok) throw new Error();
      const list = (await r.json()) as Hit[];
      setHits(list);
      if (list.length === 1) choose(list[0]);
    } catch {
      setErr("Address search is not available right now. Click the map or type the coordinates.");
    } finally {
      setBusy(false);
    }
  };
  const choose = (h: Hit) => {
    const la = Number(h.lat), ln = Number(h.lon);
    map.current?.setView([la, ln], 18);
    pick.current(la, ln);
    setHits(null);
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      {/* Not a <form>: this sits inside the fence form, so Enter is handled here. */}
      <div className="row" style={{ gap: 8 }}>
        <div className="with-icon" style={{ flex: 1 }}>
          <Icon name="search" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") search(e); }}
            placeholder="Search an address, e.g. Maharaja Super Market, Madurai"
            aria-label="Search an address"
          />
        </div>
        <Button onClick={() => search()} disabled={busy || !q.trim()}>{busy ? "Searching…" : "Find"}</Button>
      </div>
      {hits && (
        <div className="map-hits">
          {hits.length === 0 ? (
            <span className="muted small">No place found. Try a shorter address, a landmark, or the area name.</span>
          ) : (
            hits.map((h) => (
              <button key={`${h.lat},${h.lon}`} type="button" onClick={() => choose(h)}>
                <Icon name="location_on" /> <span>{h.display_name}</span>
              </button>
            ))
          )}
        </div>
      )}
      {err && <span className="muted small">{err}</span>}
      <div ref={box} className="map-box" role="application" aria-label="Map: click to place the fence centre, or drag the pin" />
      <span className="muted small">Click the map to drop the pin, or drag it to the exact entrance. The circle shows the radius.</span>
    </div>
  );
}
