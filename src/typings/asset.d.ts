/**
 * A point asset tracked on the mission (e.g. a tool or instrument left on the surface).
 * Assets belong to the mission, not to an EVA or REX.
 */
interface Asset {
  uuid: string;
  /** Trimmed and nonblank; not required to be unique. */
  name: string;
  /** Emoji code point string from the emoji picker (e.g. "1F534"); null renders `PICK_AN_ICON` (❔). */
  icon: string | null;
  /** Radius fill and emoji background color; null uses the default blue. */
  color: string | null;
  /** Shared map visibility of this asset. */
  visible: boolean;
  /** Null until the asset is placed. */
  location: AEGISPoint | null;
  elevation: number | null;
  /** Uncertainty radius in meters; zero draws no radius circle. */
  uncertaintyMeters: number;
  notes: string | null;
  /** Editable PET in seconds, initially captured from the running REX when adding the asset. */
  petSeconds: number | null;
  /** REX that supplied PET; null for a manually entered or absent PET. */
  rexUuid: string | null;
  createdAt: number;
  updatedAt: number;
}

/** The asset fields edited in the asset editor. */
type AssetEditValues = Pick<
  Asset,
  | "name"
  | "icon"
  | "color"
  | "location"
  | "elevation"
  | "uncertaintyMeters"
  | "notes"
  | "petSeconds"
  | "rexUuid"
>;

/** Unsaved Add or Edit session, including the map position preview. */
interface AssetInEdit {
  uuid: string;
  isNew: boolean;
  values: AssetEditValues;
  /** Baseline used to save only changed fields. Null for a new asset. */
  base: AssetEditValues | null;
  /** True while an elevation fetch for `values.location` is in flight. */
  elevationPending: boolean;
}

/** Text shown in each asset editor field, including invalid text not yet in `AssetInEdit.values`. */
interface AssetEditorFieldText {
  name: string;
  radius: string;
  coordinates: string;
  pet: string;
  notes: string;
}

/** A placed, visible asset as drawn on a map (the in-edit values while they are being edited). */
type AssetMapItem = Pick<Asset, "uuid" | "name" | "color" | "uncertaintyMeters"> & {
  icon: string;
  location: AEGISPoint;
};

/** Why an asset is hidden on the map by a shared flag, if it is. */
type AssetHiddenReason = "asset" | "folder" | null;

interface AssetState {
  selectedAssetUuid: string | null;
  expandedAssetUuid: string | null;
  inEdit: AssetInEdit | null;
  /** Incremented to ask the floating widget to restore and show its Assets tab. */
  assetsTabRequestId: number;
}

/** One asset as listed in the Assets report, with every value already formatted for display. */
interface AssetReportRow {
  uuid: string;
  name: string;
  /** Emoji code point string; the default icon when the asset has none. */
  icon: string;
  /** Location in the mission's grid, or lat/lng when it has none. Empty when not placed. */
  gridLocation: string;
  /** "lat, lng"; empty when not placed. */
  latLng: string;
  /** Elevation in meters with one decimal, or an em dash when unknown. */
  elevation: string;
  uncertaintyMeters: number;
  /** PET as hh:mm:ss, or an em dash when the asset has none. */
  pet: string;
  /** As-planned EVA name of the PET's REX, or an em dash. */
  evaName: string;
  /** Name of the REX that supplied the PET, or an em dash. */
  rexName: string;
  notes: string;
  /** Which visibility flag hides the asset on the mission maps, if any. */
  hiddenReason: AssetHiddenReason;
  /** UTC "yyyy-mm-dd hh:mm:ss" of the last edit (creation when never edited). */
  lastEditedUtc: string;
}

/** Assets report rows, split by whether each asset has a location. Each group is name-sorted. */
interface AssetReportGroups {
  placed: AssetReportRow[];
  notPlaced: AssetReportRow[];
}
