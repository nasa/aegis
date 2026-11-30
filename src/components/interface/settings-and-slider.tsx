import type { FunctionComponent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import debounce from "lodash/debounce";
import styles from "./settings-and-slider.module.css";
import { Checkbox, Dropdown } from "components/interface/form/globalFields";

import { getPercentOrDefault } from "utils/formatting";
import CompactColor from "@uiw/react-color-compact";
import { COLOR_PALATTE } from "utils/consts";
import { defaultGridStyle, defaultSublayerStyle } from "store/storeUtils/sublayer";

/** Slider drags fire on every step; wait for a pause before writing the style to the mission doc */
const STYLE_WRITE_DEBOUNCE_MS = 250;

const Settings_subpanel: FunctionComponent<{
  type: "vector" | "circle" | "vector-tile" | "tile" | "grid";
  uuid: string;
  styleSetter: ({ uuid, layerStyle }: { uuid: string; layerStyle: MapSublayerStyle }) => void;
  mapCircleControls?: MapCircleControls;
  mapSublayerControls?: MapSublayerControls;
  mapGridControl?: MapGridControl;
}> = ({ type, uuid, styleSetter, mapCircleControls, mapSublayerControls, mapGridControl }) => {
  mapCircleControls = mapCircleControls || {};
  mapSublayerControls = mapSublayerControls || {};

  let storedLayerStyle: MapSublayerStyle = mapSublayerControls[uuid]?.style;
  if (type === "grid") {
    storedLayerStyle = mapGridControl?.style;
  } else if (type === "circle") {
    storedLayerStyle = mapCircleControls[uuid]?.style;
  }

  // The style being edited, shown until the debounced write reaches the mission doc
  const [pendingLayerStyle, setPendingLayerStyle] = useState<{
    uuid: string;
    layerStyle: MapSublayerStyle;
  } | null>(null);
  const layerStyle =
    pendingLayerStyle?.uuid === uuid ? pendingLayerStyle.layerStyle : storedLayerStyle;

  // The setter and uuid are passed per call so a pending write goes to the item it was made for
  const debouncedStyleWriteRef = useRef(
    debounce(
      (
        styleSetterAtEdit: typeof styleSetter,
        uuidAtEdit: string,
        editedLayerStyle: MapSublayerStyle
      ) => {
        styleSetterAtEdit({ uuid: uuidAtEdit, layerStyle: editedLayerStyle });
        setPendingLayerStyle(null);
      },
      STYLE_WRITE_DEBOUNCE_MS
    )
  );

  // Write any pending style before switching items or unmounting
  useEffect(() => {
    const debouncedStyleWrite = debouncedStyleWriteRef.current;
    return () => debouncedStyleWrite.flush();
  }, [uuid]);

  // Display fallbacks for unset style fields — grid uses its own halo defaults.
  const styleDefaults = type === "grid" ? defaultGridStyle : defaultSublayerStyle;

  //default setting options to show
  let showSliders = {
    opacity: true,
    contrast: true,
    brightness: true,
    saturation: true,
    blendMode: true,
    colorPicker: false,
    weight: false,
    fillOpacity: false,
    isDashed: false,
    dashLen: false,
    altColor: false,
    altOpacity: false,
    showLabels: false,
    showLabelColor: false,
  };

  if (type === "vector") {
    showSliders = {
      opacity: true,
      contrast: false,
      brightness: false,
      saturation: false,
      blendMode: false,
      colorPicker: true,
      weight: true,
      fillOpacity: true,
      isDashed: false,
      dashLen: false,
      altColor: false,
      altOpacity: false,
      showLabels: true,
      showLabelColor: true,
    };
  } else if (type === "circle") {
    showSliders = {
      opacity: true,
      contrast: false,
      brightness: false,
      saturation: false,
      blendMode: false,
      colorPicker: true,
      weight: true,
      fillOpacity: false,
      isDashed: true,
      dashLen: true,
      altColor: true,
      altOpacity: true,
      showLabels: false,
      showLabelColor: false,
    };
  } else if (type === "vector-tile") {
    showSliders = {
      opacity: true,
      contrast: false,
      brightness: false,
      saturation: false,
      blendMode: false,
      colorPicker: true,
      weight: true,
      fillOpacity: false,
      isDashed: false,
      dashLen: false,
      altColor: false,
      altOpacity: false,
      showLabels: true,
      showLabelColor: true,
    };
  } else if (type === "grid") {
    showSliders = {
      opacity: true,
      contrast: false,
      brightness: false,
      saturation: false,
      blendMode: false,
      colorPicker: true,
      weight: true,
      fillOpacity: false,
      isDashed: false,
      dashLen: false,
      altColor: false,
      altOpacity: false,
      showLabels: true,
      showLabelColor: true,
    };
  }

  const setStyle = useCallback(
    (value: number | string | boolean, property: MapSublayerStyleKeys) => {
      const editedLayerStyle = { ...layerStyle, [property]: value };
      setPendingLayerStyle({ uuid, layerStyle: editedLayerStyle });
      debouncedStyleWriteRef.current(styleSetter, uuid, editedLayerStyle);
    },
    [uuid, layerStyle, styleSetter]
  );

  return (
    <div className={styles.slidersContainer}>
      <div className={styles.sliderTitle}>Display Adjustments</div>

      {showSliders.contrast && (
        <Slider
          display="Contrast"
          name="contrast"
          value={getPercentOrDefault(layerStyle?.contrast)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "contrast")}
        />
      )}
      {showSliders.brightness && (
        <Slider
          display="Brightness"
          name="brightness"
          value={getPercentOrDefault(layerStyle?.brightness)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "brightness")}
        />
      )}
      {showSliders.saturation && (
        <Slider
          display="Saturation"
          name="saturation"
          value={getPercentOrDefault(layerStyle?.saturation)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "saturation")}
        />
      )}
      {showSliders.colorPicker && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Stroke Color</div>
          <div className={styles.listItemControl}>
            <CompactColor
              key={`1-${JSON.stringify(layerStyle)}`} // changing the key blows it away and re-mounts
              color={layerStyle?.color}
              colors={COLOR_PALATTE}
              onChange={(color) => {
                setStyle(color.hex, "color");
              }}
            />
          </div>
        </div>
      )}
      {showSliders.opacity && (
        <Slider
          display={type === "vector" || type === "circle" ? "Stroke Opacity" : "Opacity"}
          name="opacity"
          value={getPercentOrDefault(layerStyle?.opacity)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "opacity")}
          tooltip={"Stroke Opacity"}
        />
      )}
      {showSliders.weight && (
        <Slider
          display="Stroke Weight"
          name="weight"
          value={layerStyle?.weight ? layerStyle.weight : 2}
          onChange={(e) => setStyle(Number(e.target.value), "weight")}
          min={1}
          max={5}
          unit={"px"}
          tooltip={"Stroke Weight"}
        />
      )}
      {showSliders.showLabels && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Show Labels</div>
          <div className={styles.listItemControl}>
            <Checkbox
              checked={layerStyle?.showLabels ?? true}
              onChange={(e) => {
                setStyle(e.target.checked, "showLabels");
              }}
              toolTip="Show feature labels (e.g. contour elevations)"
            />
          </div>
        </div>
      )}
      {showSliders.showLabels && (layerStyle?.showLabels ?? true) && (
        <Slider
          display="Label Min Zoom"
          name="labelMinZoom"
          value={layerStyle?.labelMinZoom ?? 0}
          onChange={(e) => setStyle(Number(e.target.value), "labelMinZoom")}
          min={0}
          max={12}
          unit={""}
          tooltip={"Only show labels at this zoom level and higher"}
        />
      )}
      {showSliders.showLabels && (layerStyle?.showLabels ?? true) && showSliders.showLabelColor && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Label Color</div>
          <div className={styles.listItemControl}>
            <CompactColor
              key={`label-color-${JSON.stringify(layerStyle)}`}
              color={layerStyle?.labelColor ?? styleDefaults.labelColor}
              colors={COLOR_PALATTE}
              onChange={(color) => {
                setStyle(color.hex, "labelColor");
              }}
            />
          </div>
        </div>
      )}
      {showSliders.showLabels && (layerStyle?.showLabels ?? true) && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Label Halo Color</div>
          <div className={styles.listItemControl}>
            <CompactColor
              key={`label-halo-${JSON.stringify(layerStyle)}`}
              color={layerStyle?.labelHaloColor ?? styleDefaults.labelHaloColor}
              colors={COLOR_PALATTE}
              onChange={(color) => {
                setStyle(color.hex, "labelHaloColor");
              }}
            />
          </div>
        </div>
      )}
      {showSliders.showLabels && (layerStyle?.showLabels ?? true) && (
        <Slider
          display="Label Halo Size"
          name="labelHaloWidth"
          value={layerStyle?.labelHaloWidth ?? styleDefaults.labelHaloWidth}
          onChange={(e) => setStyle(Number(e.target.value), "labelHaloWidth")}
          min={0}
          max={10}
          unit={"px"}
          tooltip={"Halo Size"}
        />
      )}
      {showSliders.showLabels &&
        (layerStyle?.showLabels ?? true) &&
        (layerStyle?.labelHaloWidth ?? styleDefaults.labelHaloWidth) > 0 && (
          <Slider
            display="Label Halo Opacity"
            name="labelHaloOpacity"
            value={Math.round(
              (layerStyle?.labelHaloOpacity ?? styleDefaults.labelHaloOpacity) * 100
            )}
            onChange={(e) => setStyle(Number(e.target.value) / 100, "labelHaloOpacity")}
            tooltip={"Halo Opacity"}
          />
        )}
      {showSliders.isDashed && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Dashed Line</div>
          <div className={styles.listItemControl}>
            <Checkbox
              checked={layerStyle?.isDashed || false}
              onChange={(e) => {
                setStyle(e.target.checked, "isDashed");
              }}
              toolTip="Dashed Line"
            />
          </div>
        </div>
      )}
      {layerStyle?.isDashed && showSliders.dashLen && (
        <Slider
          display="Dash Length"
          name="dashLen"
          value={layerStyle?.dashLen ? layerStyle.dashLen : 10}
          onChange={(e) => {
            setStyle(Number(e.target.value), "dashLen");
          }}
          min={1}
          max={20}
          unit={"px"}
        />
      )}
      {layerStyle?.isDashed && showSliders.altColor && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Alternate Color</div>
          <div className={styles.listItemControl}>
            <CompactColor
              key={`2-${JSON.stringify(layerStyle)}`} // changing the key blows it away and re-mounts
              color={`${layerStyle?.altColor}`}
              colors={COLOR_PALATTE}
              onChange={(color) => {
                setStyle(color.hex, "altColor");
              }}
            />
          </div>
        </div>
      )}
      {layerStyle?.isDashed && showSliders.altOpacity && (
        <Slider
          display="Alt Opacity"
          name="dashedOpacity"
          value={getPercentOrDefault(layerStyle?.altOpacity)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "altOpacity")}
        />
      )}
      {showSliders.fillOpacity && (
        <Slider
          display="Fill Opacity"
          name="fillOpacity"
          value={getPercentOrDefault(layerStyle?.fillOpacity)}
          onChange={(e) => setStyle(Number(e.target.value) / 100, "fillOpacity")}
          tooltip={"Fill Opacity"}
        />
      )}
      {showSliders.blendMode && (
        <div className={styles.listItem}>
          <div className={styles.listItemText}>Blend</div>
          <div className={styles.listItemControl}>
            <Dropdown
              selected={layerStyle?.blendMode ? layerStyle?.blendMode : "normal"}
              arrowStyle={{ top: "1px" }}
              onChange={(value) => {
                setStyle(value, "blendMode");
              }}
              toolTip="Blend Mode"
            >
              <option value="normal">Normal</option>
              <option value="color">Color</option>
              <option value="color-burn">Color Burn</option>
              <option value="color-dodge">Color Dodge</option>
              <option value="darken">Darken</option>
              <option value="difference">Difference</option>
              <option value="exclusion">Exclusion</option>
              <option value="hard-light">Hard Light</option>
              <option value="hue">Hue</option>
              <option value="lighten">Lighten</option>
              <option value="luminosity">Luminosity</option>
              <option value="multiply">Multiply</option>
              <option value="overlay">Overlay</option>
              <option value="saturation">Saturation</option>
            </Dropdown>
          </div>
        </div>
      )}
    </div>
  );
};

export default Settings_subpanel;

const Slider: FunctionComponent<{
  display: string;
  name: string;
  value: number;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  min?: number;
  max?: number;
  unit?: string;
  tooltip?: string;
}> = ({ display, name, value, onChange, min = 0, max = 100, unit = `%`, tooltip = "" }) => {
  return (
    <div className={styles.listItem}>
      <div className={styles.listItemText}>{display}</div>
      <div className={styles.listItemSlider}>
        <div className={styles.listItemPercentage}>
          {value}
          {unit}
        </div>
        <input
          type="range"
          min={min}
          max={max}
          name={name}
          data-tooltip-id="aegis-tooltip"
          data-tooltip-content={tooltip || name}
          aria-label={name}
          defaultValue={value}
          className={styles.slider}
          onChange={onChange}
        />
      </div>
    </div>
  );
};
