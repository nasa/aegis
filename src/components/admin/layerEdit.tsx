import { forwardRef, useImperativeHandle, useState, type ForwardedRef } from "react";
import styles from "./admin.module.css";
import { upsertLayers } from "http-client/layer";
import { getAccurateNow } from "utils/formatting";

export type LayerEditHandle = { save: () => Promise<void> };

/** Render a single Layer record from the DB */
function LayerEditInner(
  props: { layer: Layer; missionId: number; refreshLayerList: Function },
  ref: ForwardedRef<LayerEditHandle>
) {
  // callers set `key` to the layer uuid so opening a different layer remounts with fresh state
  const [layer, setLayer] = useState<Layer>(props.layer);

  useImperativeHandle(
    ref,
    () => ({
      save: async (): Promise<void> => {
        const res: WrappedResponse<Layer[]> = await upsertLayers(props.missionId, [
          { ...layer, updatedAt: getAccurateNow().getTime() },
        ]);
        await props.refreshLayerList();
        if (res.status !== "success") {
          throw new Error(res.message || "Error saving layer");
        }
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layer]
  );

  return (
    layer && (
      <div className={styles.sectionDiv}>
        <div className={styles.sublayerFieldGrid}>
          <div id="readOnlyDiv" className={styles.divIndent}>
            UUID: {layer.uuid}
          </div>

          <div id="nameDiv">
            <div className={styles.editDiv}>
              <label htmlFor="name">Header Layer Name</label>
            </div>
            <div className={styles.editDiv}>
              <input
                id="name"
                type="text"
                onChange={(e) => {
                  setLayer({ ...layer, name: e.target.value });
                }}
                value={layer.name}
              />
            </div>
          </div>
        </div>
      </div>
    )
  );
}

const LayerEdit = forwardRef<
  LayerEditHandle,
  { layer: Layer; missionId: number; refreshLayerList: Function }
>(LayerEditInner);

export default LayerEdit;
