// Web implementation of the OSM map, backed by Leaflet (native platforms
// resolve `OSMMap.native.tsx` instead). We build the map imperatively against a
// real DOM node so we can attach custom DivIcon markers and run our own
// screen-space clustering, mirroring the native map's look: per-sport coloured
// glyph pins for single events, and count bubbles that split/merge with zoom.
//
// Only loaded by Metro on the web platform (file extension `.web.tsx`).
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type L from "leaflet";

import { colors } from "../../constants/theme";
import type { OSMMapProps, MapMarkerSpec } from "./OSMMap";
import { FIXED_RING_FRACTION } from "./OSMMap";
export type { OSMMapProps, MapMarkerSpec } from "./OSMMap";

// Pull in the Leaflet CSS so the tiles render at the right size.
if (typeof document !== "undefined") {
  const id = "leaflet-css";
  if (!document.getElementById(id)) {
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    document.head.appendChild(link);
  }
  // Keyframes for the "you are here" dot. Leaflet markers are raw DOM, so the
  // animation has to be real CSS — RN's Animated can't reach inside a DivIcon.
  const kf = "hereby-me-dot-css";
  if (!document.getElementById(kf)) {
    const style = document.createElement("style");
    style.id = kf;
    style.textContent = `
@keyframes hereby-me-halo {
  0%   { transform: scale(0.4); opacity: 0.55; }
  70%  { opacity: 0; }
  100% { transform: scale(1);   opacity: 0; }
}
@keyframes hereby-me-core {
  0%, 100% { transform: scale(1); }
  50%      { transform: scale(1.14); }
}
@media (prefers-reduced-motion: reduce) {
  .hereby-me-halo, .hereby-me-core { animation: none !important; }
}`;
    document.head.appendChild(style);
  }
}

// Fallback viewport short-side (px) used before onLayout reports the real size.
const FALLBACK_MIN_DIM = 320;

// Two markers closer than this on screen (px) collapse into one cluster.
const CLUSTER_PX = 58;

// Web-Mercator zoom level at which `miles` spans `pixelRadius` pixels at `lat`.
function zoomForRadius(miles: number, lat: number, pixelRadius: number) {
  const meters = Math.max(1, miles * 1609.34);
  const z = Math.log2((156543.03392 * Math.cos((lat * Math.PI) / 180) * pixelRadius) / meters);
  return Math.max(3, Math.min(18, z));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

/** DivIcon HTML for a single event: a sport-coloured disc with the sport glyph.
 *  Colour alone distinguishes the activity, so we skip the (repetitive) avatar. */
function singlePinHtml(m: MapMarkerSpec): string {
  const color = m.color ?? colors.brand;
  const emoji = m.emoji ? escapeHtml(m.emoji) : "";
  return `
    <div style="width:32px;height:32px;border-radius:16px;background:${color};border:2px solid #fff;box-sizing:border-box;display:flex;align-items:center;justify-content:center;font-size:16px;line-height:1;box-shadow:0 1px 4px rgba(0,0,0,0.3)">${emoji}</div>`;
}

/** On-screen size of the "you are here" marker box. The halo animates out to
 *  fill it, so the box has to be as wide as the halo's largest frame. */
const ME_BOX = 46;

/** DivIcon HTML for the viewer's own position: a bright core that breathes,
 *  inside a halo that keeps rippling outwards. Deliberately louder than a post
 *  pin — it's the one marker you look for while walking. */
function mePinHtml(): string {
  const c = colors.accentBlue;
  return `
    <div style="width:${ME_BOX}px;height:${ME_BOX}px;position:relative;pointer-events:none">
      <div class="hereby-me-halo" style="position:absolute;inset:0;border-radius:50%;background:${c};animation:hereby-me-halo 2.2s cubic-bezier(0.2,0.6,0.35,1) infinite"></div>
      <div style="position:absolute;inset:${(ME_BOX - 26) / 2}px;border-radius:50%;background:${c};opacity:0.22"></div>
      <div class="hereby-me-core" style="position:absolute;inset:${(ME_BOX - 16) / 2}px;border-radius:50%;background:${c};border:3px solid #fff;box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,0.4);animation:hereby-me-core 2.2s ease-in-out infinite"></div>
    </div>`;
}

/** DivIcon HTML for a cluster: a round count bubble sized by member count. */
function clusterHtml(count: number, color: string): string {
  const size = count >= 10 ? 46 : count >= 5 ? 40 : 34;
  const font = count >= 10 ? 16 : 14;
  return `
    <div style="width:${size}px;height:${size}px;border-radius:${size / 2}px;background:${color};border:3px solid #fff;box-sizing:border-box;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:${font}px;box-shadow:0 1px 4px rgba(0,0,0,0.35)">${count}</div>`;
}

type Cluster = { lat: number; lng: number; members: MapMarkerSpec[] };

/** Greedy screen-space clustering using Leaflet's own lat/lng→pixel projection
 *  so it stays correct at every zoom. Nearby pins merge; they split as you zoom. */
function clusterMarkers(map: L.Map, markers: MapMarkerSpec[]): Cluster[] {
  const pts = markers.map((m) => ({
    m,
    p: map.latLngToLayerPoint([m.coordinate.lat, m.coordinate.lng]),
  }));
  const used = new Array(pts.length).fill(false);
  const clusters: Cluster[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const members = [pts[i].m];
    let sumLat = pts[i].m.coordinate.lat;
    let sumLng = pts[i].m.coordinate.lng;
    for (let j = i + 1; j < pts.length; j++) {
      if (used[j]) continue;
      if (pts[i].p.distanceTo(pts[j].p) <= CLUSTER_PX) {
        used[j] = true;
        members.push(pts[j].m);
        sumLat += pts[j].m.coordinate.lat;
        sumLng += pts[j].m.coordinate.lng;
      }
    }
    clusters.push({ lat: sumLat / members.length, lng: sumLng / members.length, members });
  }
  return clusters;
}

export function OSMMap(props: OSMMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const LRef = useRef<typeof import("leaflet") | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const resizeObsRef = useRef<ResizeObserver | null>(null);
  // Focus-session bookkeeping: when a post detail opens we remember where the
  // viewer was looking, so closing it restores that pan/zoom rather than
  // snapping back to the default radius view.
  const prevFocusedRef = useRef(false);
  const savedViewRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  // Latest props read by imperative handlers without re-subscribing.
  const propsRef = useRef(props);
  propsRef.current = props;

  const fixedMode = props.fixedRadiusMiles != null;
  const measured = Math.min(dims.w, dims.h);
  const pixelRadius = (measured > 0 ? measured : FALLBACK_MIN_DIM) * FIXED_RING_FRACTION;

  // Re-cluster + repaint markers and the radius circle for the current view.
  const redraw = () => {
    const map = mapRef.current;
    const L = LRef.current;
    const overlays = overlayLayerRef.current;
    if (!map || !L || !overlays) return;
    overlays.clearLayers();

    const p = propsRef.current;
    const fixed = p.fixedRadiusMiles != null;

    // Geographic circle only in the legacy (non-fixed) mode.
    if (!fixed && p.radiusMiles) {
      L.circle([p.center.lat, p.center.lng], {
        radius: p.radiusMiles * 1609.34,
        color: colors.brand,
        weight: 2,
        fillColor: colors.brand,
        fillOpacity: 0.18,
      }).addTo(overlays);
    }

    // The viewer's own position is drawn on its own — never clustered, never
    // tappable — so it can't merge into a count bubble or swallow a pin tap.
    const all = p.markers ?? [];
    for (const m of all) {
      if (m.variant !== "me") continue;
      L.marker([m.coordinate.lat, m.coordinate.lng], {
        icon: L.divIcon({
          html: mePinHtml(),
          className: "",
          iconSize: [ME_BOX, ME_BOX],
          iconAnchor: [ME_BOX / 2, ME_BOX / 2],
        }),
        interactive: false,
        keyboard: false,
      }).addTo(overlays);
    }

    const clusters = clusterMarkers(
      map,
      all.filter((m) => m.variant !== "me"),
    );
    for (const c of clusters) {
      if (c.members.length === 1) {
        const m = c.members[0];
        const marker = L.marker([m.coordinate.lat, m.coordinate.lng], {
          icon: L.divIcon({
            html: singlePinHtml(m),
            className: "",
            iconSize: [32, 32],
            iconAnchor: [16, 16],
          }),
        });
        marker.on("click", () => {
          // Prefer the in-place popup (single-member "cluster") over navigation
          // so a single pin opens the same floating card as a cluster.
          const cb = propsRef.current.onClusterPress;
          if (cb) {
            const pt = map.latLngToContainerPoint([m.coordinate.lat, m.coordinate.lng]);
            cb([m.id], { x: pt.x, y: pt.y });
          } else {
            m.onPress?.();
          }
        });
        marker.addTo(overlays);
      } else {
        // A dominant colour makes single-sport clusters read at a glance; mixed
        // clusters fall back to brand orange.
        const first = c.members[0].color ?? colors.brand;
        const uniform = c.members.every((mm) => (mm.color ?? colors.brand) === first);
        const size = c.members.length >= 10 ? 46 : c.members.length >= 5 ? 40 : 34;
        const marker = L.marker([c.lat, c.lng], {
          icon: L.divIcon({
            html: clusterHtml(c.members.length, uniform ? first : colors.brand),
            className: "",
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
          }),
        });
        marker.on("click", () => {
          const cb = propsRef.current.onClusterPress;
          if (cb) {
            const pt = map.latLngToContainerPoint([c.lat, c.lng]);
            cb(
              c.members.map((mm) => mm.id),
              { x: pt.x, y: pt.y },
            );
          } else if (p.fixedRadiusMiles == null) {
            map.flyTo([c.lat, c.lng], Math.min(19, map.getZoom() + 2), { duration: 0.3 });
          }
        });
        marker.addTo(overlays);
      }
    }
  };

  // Create the map once (Leaflet is imported lazily so it never touches native).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const leaflet = await import("leaflet");
      if (cancelled || !containerRef.current || mapRef.current) return;
      LRef.current = leaflet;
      const p = propsRef.current;
      const fixed = p.fixedRadiusMiles != null;

      const map = leaflet.map(containerRef.current, {
        zoomControl: false,
        attributionControl: false,
        // Lock zoom gestures in "life circle" mode so the fixed ring always
        // represents the chosen mileage; panning stays on.
        scrollWheelZoom: !fixed,
        doubleClickZoom: !fixed,
        touchZoom: !fixed,
        boxZoom: !fixed,
        zoomSnap: fixed ? 0 : 1,
      });
      leaflet
        .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 })
        .addTo(map);
      overlayLayerRef.current = leaflet.layerGroup().addTo(map);
      mapRef.current = map;

      const initZoom = fixed
        ? zoomForRadius(p.fixedRadiusMiles!, p.center.lat, pixelRadius)
        : p.spanDeg
          ? Math.round(14 - Math.log2(p.spanDeg / 0.04))
          : 13;
      map.setView([p.center.lat, p.center.lng], Math.max(3, Math.min(18, initZoom)));

      map.on("click", (e: any) =>
        propsRef.current.onMapPress?.({ lat: e.latlng.lat, lng: e.latlng.lng }),
      );
      map.on("moveend", () => {
        const c = map.getCenter();
        propsRef.current.onRegionChange?.({ lat: c.lat, lng: c.lng });
        redraw();
      });
      map.on("zoomend", redraw);
      redraw();

      // Leaflet caches the container size; when this screen is a tab that gets
      // hidden (display:none → size 0) and shown again, the cached size is stale
      // and tiles render misaligned/grey until a manual refresh. Observe the
      // container and invalidateSize() on every resize (incl. hide→show) so the
      // map self-heals on tab re-entry without a reload.
      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        const ro = new ResizeObserver(() => {
          const m = mapRef.current;
          if (!m) return;
          m.invalidateSize();
          redraw();
        });
        ro.observe(containerRef.current);
        resizeObsRef.current = ro;
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-zoom / recenter on radius, span, or explicit recenter changes. Center is
  // read fresh (not a dep) so user panning isn't fought by a re-`setView`.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.invalidateSize();
    const p = propsRef.current;
    const wasFocused = prevFocusedRef.current;
    const nowFocused = !!p.focused;
    // Leaflet's zoom animation only survives short hops. With `animate: true`
    // and a destination outside the current viewport it starts a CSS transition
    // whose `transitionend` never arrives, so `_animatingZoom` stays true and the
    // map silently keeps the OLD view forever. Tapping "locate me" while the
    // saved area is in another city hits exactly that. Animate only when the
    // destination is already on screen; otherwise jump.
    const goTo = (lat: number, lng: number, zoom: number) => {
      const animate =
        map.getBounds().contains([lat, lng] as any) && Math.abs(zoom - map.getZoom()) <= 3;
      map.setView([lat, lng], zoom, { animate });
    };
    const applySpan = () => {
      if (!p.spanDeg) return;
      const z = Math.round(14 - Math.log2(p.spanDeg / 0.04));
      goTo(p.center.lat, p.center.lng, Math.max(3, Math.min(18, z)));
    };
    if (fixedMode) {
      goTo(p.center.lat, p.center.lng, zoomForRadius(p.fixedRadiusMiles!, p.center.lat, pixelRadius));
    } else if (nowFocused && !wasFocused) {
      // Opening a post: stash the viewer's current pan/zoom, then fly in tight.
      const c = map.getCenter();
      savedViewRef.current = { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
      applySpan();
    } else if (!nowFocused && wasFocused && savedViewRef.current) {
      // Closing the post: return to exactly where they were before opening it,
      // instead of resetting to the wide default radius view.
      const s = savedViewRef.current;
      savedViewRef.current = null;
      goTo(s.lat, s.lng, s.zoom);
    } else {
      applySpan();
    }
    prevFocusedRef.current = nowFocused;
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.recenterToken, props.spanDeg, props.fixedRadiusMiles, pixelRadius]);

  // Repaint markers / circle when they change (no view change).
  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.markers, props.radiusMiles, props.center.lat, props.center.lng]);

  // Tear down on unmount.
  useEffect(() => {
    return () => {
      resizeObsRef.current?.disconnect();
      resizeObsRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <View
      style={{ flex: 1 }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setDims((d) => (d.w === width && d.h === height ? d : { w: width, h: height }));
      }}
    >
      <div
        ref={containerRef}
        style={{ width: "100%", height: "100%", minHeight: 200, background: "#E8EEF2" }}
      />
      {fixedMode ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              width: pixelRadius * 2,
              height: pixelRadius * 2,
              borderRadius: pixelRadius,
              borderWidth: 2,
              borderColor: colors.brand,
              backgroundColor: "rgba(255,107,53,0.14)",
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
