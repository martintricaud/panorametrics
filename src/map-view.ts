import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GeoBounds } from "./terrain/terrain.ts";
import { tileBlock, windowBounds } from "./terrain/tiles.ts";

const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const TILE_CREDIT =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Highest zoom of the OpenStreetMap tiles. */
const MAX_MAP_ZOOM = 19;

/** Lowest map zoom. The world is then 2048 pixels wide, which is wider than the map element. */
const MIN_MAP_ZOOM = 3;

/** Limits of the map centre, in degrees. `tileBlock` accepts every point inside them. */
const MAX_LATITUDE = 85;
const MAX_LONGITUDE = 180;

/** Pixels between the frame and the edges of the map when the zoom is chosen for the frame. */
const FRAME_PADDING = 16;

/** A point in degrees. */
export type Location = { latitude: number; longitude: number };

export type MapView = {
  /** Returns the centre of the map. It is always a point that `tileBlock` accepts. */
  centre: () => Location;
  /** Sets the elevation zoom of the frame. The map zooms out if the frame does not fit in it. */
  setDetail: (zoom: number) => void;
  /** Shows an image at the given bounds. It replaces the previous image. */
  showHeatmap: (image: Blob, bounds: GeoBounds) => void;
  /** Sets the opacity of the current image and of the next ones, from 0 to 1. */
  setHeatmapOpacity: (opacity: number) => void;
  /** Reads the size of the container again. Call it when the container becomes visible. */
  invalidateSize: () => void;
};

const clamp = (value: number, limit: number): number => Math.min(limit, Math.max(-limit, value));

const toLatLngBounds = ({ north, south, west, east }: GeoBounds): L.LatLngBounds =>
  L.latLngBounds([south, west], [north, east]);

/**
 * Creates an OpenStreetMap map in a container.
 * A frame marks the area that `loadTerrain` returns for the map centre and the detail level.
 * The frame follows the map centre in steps of one tile of the elevation grid.
 *
 * @param detail   Elevation zoom of the frame
 */
export function createMapView(
  container: HTMLElement,
  { latitude, longitude, detail }: Location & { detail: number },
): MapView {
  let frameZoom = detail;
  let heatmapOpacity = 1;
  let overlay: L.ImageOverlay | null = null;
  let imageUrl: string | null = null;

  const map = L.map(container, {
    center: [latitude, longitude],
    zoom: detail,
    minZoom: MIN_MAP_ZOOM,
    maxZoom: MAX_MAP_ZOOM,
    maxBounds: [
      [-MAX_LATITUDE, -MAX_LONGITUDE],
      [MAX_LATITUDE, MAX_LONGITUDE],
    ],
    maxBoundsViscosity: 1,
  });

  function centre(): Location {
    const { lat, lng } = map.getCenter();
    return { latitude: clamp(lat, MAX_LATITUDE), longitude: clamp(lng, MAX_LONGITUDE) };
  }

  function frameBounds(): L.LatLngBounds {
    const point = centre();
    return toLatLngBounds(windowBounds(tileBlock(point.latitude, point.longitude, frameZoom)));
  }

  /** Zooms out until the whole frame is visible. The map centre does not change. */
  function fitFrame(): void {
    const bounds = frameBounds();
    if (map.getBounds().contains(bounds)) return;
    const padding = L.point(2 * FRAME_PADDING, 2 * FRAME_PADDING);
    const zoom = Math.min(map.getZoom(), map.getBoundsZoom(bounds, false, padding));
    map.setZoom(zoom, { animate: false });
    // The frame is not centred on the map, so it can need one more level.
    if (!map.getBounds().contains(bounds)) map.setZoom(zoom - 1, { animate: false });
  }

  fitFrame();
  const frame = L.rectangle(frameBounds(), {
    color: "#111",
    weight: 3,
    fill: false,
    interactive: false,
  }).addTo(map);
  map.on("move", () => { frame.setBounds(frameBounds()); });
  L.tileLayer(TILE_URL, { maxZoom: MAX_MAP_ZOOM, attribution: TILE_CREDIT }).addTo(map);

  return {
    centre,
    setDetail(zoom) {
      frameZoom = zoom;
      frame.setBounds(frameBounds());
      fitFrame();
    },
    showHeatmap(image, bounds) {
      const previousUrl = imageUrl;
      imageUrl = URL.createObjectURL(image);
      if (overlay) {
        overlay.setUrl(imageUrl).setBounds(toLatLngBounds(bounds));
      } else {
        overlay = L.imageOverlay(imageUrl, toLatLngBounds(bounds), {
          opacity: heatmapOpacity,
          alt: "Heatmap of the equivalent distance",
        }).addTo(map);
      }
      if (previousUrl) URL.revokeObjectURL(previousUrl);
    },
    setHeatmapOpacity(opacity) {
      heatmapOpacity = opacity;
      overlay?.setOpacity(opacity);
    },
    invalidateSize() {
      map.invalidateSize();
    },
  };
}
