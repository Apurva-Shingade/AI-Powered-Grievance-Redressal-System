"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { MapPin } from "lucide-react";
import "leaflet/dist/leaflet.css";

const MapContainer = dynamic(
  () => import("react-leaflet").then((mod) => mod.MapContainer),
  { ssr: false }
);
const TileLayer = dynamic(
  () => import("react-leaflet").then((mod) => mod.TileLayer),
  { ssr: false }
);
const Marker = dynamic(
  () => import("react-leaflet").then((mod) => mod.Marker),
  { ssr: false }
);
const Popup = dynamic(
  () => import("react-leaflet").then((mod) => mod.Popup),
  { ssr: false }
);
const CircleMarker = dynamic(
  () => import("react-leaflet").then((mod) => mod.CircleMarker),
  { ssr: false }
);

export interface MapGrievance {
  id: number;
  description: string;
  category: string;
  priority: string;
  region: string;
  latitude: number | null;
  longitude: number | null;
  status: string;
}

export interface HotspotPoint {
  location: string;
  lat: number;
  lng: number;
  complaint_count: number;
  categories: string[];
  severity: string;
}

const getMarkerIcon = () => {
  if (typeof window === "undefined") return undefined;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const L = require("leaflet");
  return L.icon({
    iconUrl: "https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon.png",
    iconRetinaUrl: "https://unpkg.com/leaflet@1.7.1/dist/images/marker-icon-2x.png",
    shadowUrl: "https://unpkg.com/leaflet@1.7.1/dist/images/marker-shadow.png",
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
  });
};

export default function AdminGrievanceMap({
  grievances,
  hotspots = [],
  heightClass = "h-[360px] sm:h-[460px] lg:h-[580px]",
}: {
  grievances: MapGrievance[];
  hotspots?: HotspotPoint[];
  heightClass?: string;
}) {
  const geoGrievances = useMemo(
    () => grievances.filter((g) => g.latitude !== null && g.longitude !== null),
    [grievances]
  );

  const center: [number, number] = useMemo(() => {
    if (geoGrievances.length > 0) {
      return [geoGrievances[0].latitude!, geoGrievances[0].longitude!];
    }
    if (hotspots.length > 0) {
      return [hotspots[0].lat, hotspots[0].lng];
    }
    return [19.1692, 77.3197];
  }, [geoGrievances, hotspots]);

  return (
    <div
      className={`bg-white p-1.5 rounded-md border border-[#E4E4E7] ${heightClass} relative z-0 overflow-hidden`}
    >
      {geoGrievances.length === 0 && hotspots.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center text-[#52525B] gap-2">
          <MapPin size={28} className="text-[#1D4ED8]" />
          <p className="text-sm font-medium">No geo-tagged grievances available yet.</p>
        </div>
      ) : (
        <MapContainer
          center={center}
          zoom={geoGrievances.length === 1 ? 15 : 13}
          style={{ height: "100%", width: "100%", borderRadius: "4px" }}
        >
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
          />

          {hotspots.map((h, i) => (
            <CircleMarker
              key={`hs-${i}`}
              center={[h.lat, h.lng]}
              radius={Math.min(28, 10 + h.complaint_count * 3)}
              pathOptions={{
                color: h.severity === "High" ? "#9F1239" : "#B45309",
                fillColor: h.severity === "High" ? "#E11D48" : "#D97706",
                fillOpacity: 0.25,
              }}
            >
              <Popup>
                <div className="text-xs space-y-1">
                  <strong className="text-[#9F1239] block">
                    Hotspot: {h.location} ({h.severity})
                  </strong>
                  <p>{h.complaint_count} complaints clustered</p>
                  <p className="text-slate-500">{h.categories.join(", ")}</p>
                </div>
              </Popup>
            </CircleMarker>
          ))}

          {geoGrievances.map((g) => (
            <Marker key={g.id} position={[g.latitude!, g.longitude!]} icon={getMarkerIcon()}>
              <Popup>
                <div className="text-xs space-y-1 max-w-[220px]">
                  <strong className="block text-[#154D3E]">
                    #{g.id} • {g.category}
                  </strong>
                  <p className="text-slate-700">{g.description}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="bg-slate-100 px-2 py-0.5 rounded-[2px] border text-[11px]">
                      {g.status}
                    </span>
                    <span className="text-slate-500">{g.region || "N/A"}</span>
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      )}
    </div>
  );
}
