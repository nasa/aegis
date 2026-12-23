import type { FunctionComponent } from "react";
import { useState } from "react";
import stmStyles from "./stmEdit.module.css";
import adminStyles from "./admin.module.css";
import adminCommon from "pages/admin/adminCommon.module.css";
import { v4 as uuidv4 } from "uuid";
import {
  generateBlankStmLvl1,
  generateBlankStmLvl2,
  generateBlankStmLvl3,
} from "store/storeUtils/stm";
import { Checkbox, InLineEditInput } from "components/interface/form/globalFields";
import type { AutomergeUrl } from "@automerge/automerge-repo";
import { getAccurateNow } from "utils/formatting";
import { useDocSelector } from "utils/useDocSelector";
import { applyReplaceStmTree, applyUpsertStmLevel } from "operations/apply/apply-mission-stm";
import { deepEqual } from "utils/useAppSelector";
import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { showNotificationDialog } from "components/notificationDialog";

type ChangeMission = (updateFn: (m: Mission) => void) => void;

const STMEdit: FunctionComponent<{
  changeMission: ChangeMission;
  missionId: number;
  automergeUrl: AutomergeUrl;
  allLevel1s: STMLevel1[];
  allLevel2s: STMLevel2[];
  allLevel3s: STMLevel3[];
}> = ({ changeMission, missionId, automergeUrl, allLevel1s, allLevel2s, allLevel3s }) => {
  //track states of selected STM items in the drop downs
  const [userSelectedLevel1Uuid, setSelectedLevel1Uuid] = useState<string>(null);
  const [userSelectedLevel2Uuid, setSelectedLevel2Uuid] = useState<string>(null);

  //default to the first level1, and the first level2 under the selected level1, until the user
  //picks one. A user selection that was deleted, or a level2 that is not under the selected
  //level1, falls back to the default so new children are never added under a deleted parent.
  const selectedLevel1Uuid = allLevel1s?.some((level1) => level1.uuid === userSelectedLevel1Uuid)
    ? userSelectedLevel1Uuid
    : (allLevel1s?.[0]?.uuid ?? null);
  const level2sUnderSelectedLevel1 = allLevel2s.filter(
    (level2) => level2.level1Uuid === selectedLevel1Uuid
  );
  const selectedLevel2Uuid = level2sUnderSelectedLevel1.some(
    (level2) => level2.uuid === userSelectedLevel2Uuid
  )
    ? userSelectedLevel2Uuid
    : (level2sUnderSelectedLevel1[0]?.uuid ?? null);

  return (
    <>
      <div id="stmEdit_div" className={adminStyles.sectionDiv}>
        <div className={adminStyles.sectionDivHeading}>Add/Delete STM</div>
        <div>
          <div className={stmStyles.div_select} />
          <div id="div_addLevel1" className={stmStyles.div_add}>
            <NewLevel1Fields changeMission={changeMission} />
          </div>
        </div>
        {allLevel1s?.length > 0 && selectedLevel1Uuid && (
          <div>
            <div id="div_selectLevel1s" className={stmStyles.div_select}>
              <Level1Select
                level1s={allLevel1s}
                selectedLevel1Uuid={selectedLevel1Uuid}
                setSelectedLevel1Uuid={setSelectedLevel1Uuid}
                setSelectedLevel2UUID={setSelectedLevel2Uuid}
              />
            </div>
            <div id="div_addLevel2" className={stmStyles.div_add}>
              <NewLevel2Fields level1Uuid={selectedLevel1Uuid} changeMission={changeMission} />
            </div>
          </div>
        )}
        <div>
          <div id="div_selectLevel2" className={stmStyles.div_select}>
            <Level2Select
              allLevel2s={allLevel2s}
              level1Uuid={selectedLevel1Uuid}
              selectedLevel2Uuid={selectedLevel2Uuid}
              setSelectedLevel2Uuid={setSelectedLevel2Uuid}
            />
          </div>
          <div id="div_addLevel3" className={stmStyles.div_add}>
            <NewLevel3Fields level2Uuid={selectedLevel2Uuid} changeMission={changeMission} />
          </div>
        </div>
        *STM items can only be deleted if they have no children
      </div>
      <div className={adminStyles.sectionDiv}>
        <div className={adminStyles.sectionDivHeading}>STM Level Names</div>
        <LevelNames automergeUrl={automergeUrl} changeMission={changeMission} />
      </div>
      <div className={adminStyles.sectionDiv}>
        <div className={adminStyles.sectionDivHeading}>Import/Export STM</div>
        <ExportSTM allLevel1s={allLevel1s} allLevel2s={allLevel2s} allLevel3s={allLevel3s} />
        <div className={stmStyles.importExport}>
          <ImportSTM missionId={missionId} changeMission={changeMission} />
        </div>
      </div>
    </>
  );
};

/**
 * Replace every STM item on the mission with the items from an exported STM JSON. New uuids
 * are allocated so the import never collides with items from another mission.
 */
const parseImportSTM = (
  stmJson: string
):
  | { stm: { level1s: STMLevel1[]; level2s: STMLevel2[]; level3s: STMLevel3[] } }
  | { error: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stmJson);
  } catch {
    return { error: "Invalid STM JSON. Check that the file contains valid JSON." };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: "STM JSON must be an object containing level1s, level2s, and level3s arrays." };
  }

  const candidate = parsed as Record<string, unknown>;
  const keys = ["level1s", "level2s", "level3s"] as const;
  for (const key of keys) {
    if (candidate[key] !== undefined && !Array.isArray(candidate[key])) {
      return { error: `STM ${key} must be an array.` };
    }
  }

  const level1s = (candidate.level1s ?? []) as STMLevel1[];
  const level2s = (candidate.level2s ?? []) as STMLevel2[];
  const level3s = (candidate.level3s ?? []) as STMLevel3[];
  const allItems = [...level1s, ...level2s, ...level3s] as Array<Record<string, unknown>>;
  const allUuids = new Set<string>();
  for (const [index, item] of allItems.entries()) {
    if (
      typeof item !== "object" ||
      item === null ||
      typeof item.uuid !== "string" ||
      item.uuid.trim() === "" ||
      typeof item.name !== "string" ||
      typeof item.numbering !== "string"
    ) {
      return { error: `STM entry ${index + 1} must have string uuid, name, and numbering fields.` };
    }
    if (allUuids.has(item.uuid)) return { error: `Duplicate STM UUID: ${item.uuid}.` };
    allUuids.add(item.uuid);
  }

  const level1Uuids = new Set(level1s.map((item) => item.uuid));
  const level2Uuids = new Set(level2s.map((item) => item.uuid));
  if (level2s.some((item) => !level1Uuids.has(item.level1Uuid))) {
    return { error: "STM level2s contains a reference to a missing level1." };
  }
  if (level3s.some((item) => !level2Uuids.has(item.level2Uuid))) {
    return { error: "STM level3s contains a reference to a missing level2." };
  }
  return { stm: { level1s, level2s, level3s } };
};

const destructiveImportSTM = (
  stm: { level1s: STMLevel1[]; level2s: STMLevel2[]; level3s: STMLevel3[] },
  missionId: number,
  changeMission: ChangeMission
) => {
  const now = getAccurateNow().getTime();
  const level1s: STMLevel1[] = [];
  const level2s: STMLevel2[] = [];
  const level3s: STMLevel3[] = [];
  for (const obj of stm.level1s) {
    const newLevel1: STMLevel1 = {
      uuid: uuidv4(),
      name: obj.name,
      numbering: obj.numbering,
      createdAt: now,
      updatedAt: now,
    };
    level1s.push(newLevel1);
    for (const level2 of stm.level2s.filter((g) => g.level1Uuid === obj.uuid)) {
      const newLevel2: STMLevel2 = {
        uuid: uuidv4(),
        name: level2.name,
        numbering: level2.numbering,
        level1Uuid: newLevel1.uuid,
        createdAt: now,
        updatedAt: now,
      };
      level2s.push(newLevel2);
      for (const level3 of stm.level3s.filter((i) => i.level2Uuid === level2.uuid)) {
        level3s.push({
          uuid: uuidv4(),
          name: level3.name,
          numbering: level3.numbering,
          level2Uuid: newLevel2.uuid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }
  changeMission((m) => applyReplaceStmTree(m, { level1s, level2s, level3s }));
};

const LevelNames: FunctionComponent<{
  automergeUrl: AutomergeUrl;
  changeMission: ChangeMission;
}> = ({ automergeUrl, changeMission }) => {
  const partialMission = useDocSelector(
    automergeUrl,
    (doc: Mission) => ({
      id: doc.id,
      stmLevel1Enabled: doc.stmLevel1Enabled,
      stmLevel1Name: doc.stmLevel1Name,
      stmLevel2Name: doc.stmLevel2Name,
      stmLevel3Name: doc.stmLevel3Name,
    }),
    deepEqual
  );

  return (
    <>
      {partialMission && (
        <div className={stmStyles.levelNames}>
          <div className={stmStyles.levelNameInput}>
            <InLineEditInput
              value={partialMission.stmLevel1Name}
              editing={true}
              fieldProps={{
                name: "level1Name",
                ariaLabel: "Level 1 Name",
                style: { width: "100%" },
                validators: [],
                label: { label: "Level 1 Name", className: adminStyles.editLabel },
              }}
              onSubmit={(value) => {
                changeMission((m: Mission) => {
                  m.stmLevel1Name = value;
                });
              }}
              key={`${partialMission.id}-stmLevel1Name`}
              debounceSubmit={false}
            />
            <Checkbox
              checked={partialMission.stmLevel1Enabled}
              label={"Enable Level 1"}
              onChange={(value) => {
                changeMission((m: Mission) => {
                  m.stmLevel1Enabled = value.target.checked;
                });
              }}
              uniqueId={`${partialMission.id}-stmLevel1Enabled`}
            />
          </div>
          <div className={stmStyles.levelNameInput}>
            <InLineEditInput
              value={partialMission.stmLevel2Name}
              editing={true}
              fieldProps={{
                name: "level2name",
                ariaLabel: "Level 2 Name",
                style: { width: "100%" },
                validators: [],
                label: { label: "Level 2 Name", className: adminStyles.editLabel },
              }}
              onSubmit={(value) => {
                changeMission((m: Mission) => {
                  m.stmLevel2Name = value;
                });
              }}
              key={`${partialMission.id}-stmLevel2Name`}
              debounceSubmit={false}
            />
          </div>
          <div className={stmStyles.levelNameInput}>
            <InLineEditInput
              value={partialMission.stmLevel3Name}
              editing={true}
              fieldProps={{
                name: "level3name",
                ariaLabel: "Level 3 Name",
                style: { width: "100%" },
                validators: [],
                label: { label: "Level 3 Name", className: adminStyles.editLabel },
              }}
              onSubmit={(value) => {
                changeMission((m: Mission) => {
                  m.stmLevel3Name = value;
                });
              }}
              key={`${partialMission.id}-stmLevel3Name`}
              debounceSubmit={false}
            />
          </div>
        </div>
      )}
    </>
  );
};

const ExportSTM: FunctionComponent<{
  allLevel1s: STMLevel1[];
  allLevel2s: STMLevel2[];
  allLevel3s: STMLevel3[];
}> = ({ allLevel1s, allLevel2s, allLevel3s }) => {
  // strip out createdAt and updatedAt from all STM items
  // keep uuid in order to maintain relationship
  const level1s = allLevel1s.map((level1: STMLevel1) => {
    return {
      uuid: level1.uuid,
      name: level1.name,
      numbering: level1.numbering,
    };
  });
  const level2s = allLevel2s.map((level2: STMLevel2) => {
    return {
      uuid: level2.uuid,
      name: level2.name,
      numbering: level2.numbering,
      level1Uuid: level2.level1Uuid,
    };
  });
  const level3s = allLevel3s.map((level3: STMLevel3) => {
    return {
      uuid: level3.uuid,
      name: level3.name,
      numbering: level3.numbering,
      level2Uuid: level3.level2Uuid,
    };
  });

  const stm = {
    level1s,
    level2s,
    level3s,
  };

  const exportSTM = () => {
    const stmString = JSON.stringify(stm);
    const stmBlob = new Blob([stmString], { type: "application/json" });
    const stmUrl = URL.createObjectURL(stmBlob);
    const downloadLink = document.createElement("a");
    downloadLink.href = stmUrl;
    downloadLink.download = "stm.json";
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
  };

  return (
    <>
      <div className={stmStyles.exportContainer}>
        <button onClick={exportSTM} className={adminCommon.button}>
          Export STM to JSON
        </button>
      </div>
    </>
  );
};

const ImportSTM: FunctionComponent<{
  missionId: number;
  changeMission: ChangeMission;
}> = ({ missionId, changeMission }) => {
  const [stmJson, setStmJson] = useState<string>("");
  const [importError, setImportError] = useState<string>("");

  return (
    <>
      <textarea
        id="importStm"
        value={stmJson}
        placeholder="paste STM json to import here"
        onChange={(e) => {
          setStmJson(e.target.value);
          setImportError("");
        }}
        style={{ width: "500px" }}
      />
      <button
        disabled={stmJson.trim() === ""}
        onClick={async () => {
          const result = parseImportSTM(stmJson);
          if ("error" in result) {
            setImportError(result.error);
            return;
          }
          const confirmed = await showNotificationDialog({
            message:
              "Are you sure you want to import? This will destroy all existing STM records for this mission",
            buttons: "okCancel",
          });
          if (!confirmed) return;
          destructiveImportSTM(result.stm, missionId, changeMission);
          setStmJson("");
        }}
        className={adminCommon.button}
      >
        Import STM
      </button>
      {importError && <div role="alert">{importError}</div>}
    </>
  );
};

/*****************************/
/** ADD/EDIT STM COMPONENTS **/
/*****************************/

//Level1 select component.
const Level1Select: FunctionComponent<{
  level1s: STMLevel1[];
  selectedLevel1Uuid: string;
  setSelectedLevel1Uuid: (uuid: string) => void;
  setSelectedLevel2UUID: (uuid: string) => void;
}> = ({ level1s, setSelectedLevel1Uuid, selectedLevel1Uuid, setSelectedLevel2UUID }) => {
  return (
    <>
      <label htmlFor="objSelect" className={stmStyles.selectLabel}>
        Select Level1
      </label>
      <select
        id="objSelect"
        onChange={(e) => {
          setSelectedLevel1Uuid(e.target.value);
          //reset selected level2 when level1 changes
          setSelectedLevel2UUID(null);
        }}
        value={selectedLevel1Uuid}
        className={stmStyles.selectField}
      >
        {level1s.map((obj: STMLevel1) => {
          return (
            <option key={obj.uuid} value={obj.uuid}>
              {`${obj.numbering}: ${obj.name}`}
            </option>
          );
        })}
      </select>
    </>
  );
};

/** Level2 select component */
const Level2Select: FunctionComponent<{
  allLevel2s: STMLevel2[];
  level1Uuid: string;
  selectedLevel2Uuid: string;
  setSelectedLevel2Uuid: (uuid: string) => void;
}> = ({ allLevel2s, level1Uuid, selectedLevel2Uuid, setSelectedLevel2Uuid }) => {
  //filter down level2s
  const filteredLevel2s = allLevel2s.filter((level2) => level2.level1Uuid === level1Uuid);

  return (
    filteredLevel2s?.length > 0 &&
    selectedLevel2Uuid && (
      <>
        <label htmlFor="level2Select" className={stmStyles.selectLabel}>
          Select Level2
        </label>
        <select
          id="level2Select"
          onChange={(e) => setSelectedLevel2Uuid(e.target.value)}
          value={selectedLevel2Uuid}
          className={stmStyles.selectField}
        >
          {filteredLevel2s.map((obj: STMLevel2) => {
            return (
              <option key={obj.uuid} value={obj.uuid}>
                {`${obj.numbering}: ${obj.name}`}
              </option>
            );
          })}
        </select>
      </>
    )
  );
};

/** Add new level1 component */
const NewLevel1Fields: FunctionComponent<{
  changeMission: ChangeMission;
}> = ({ changeMission }) => {
  const [newLevel1, setNewLevel1] = useState<STMLevel1>(generateBlankStmLvl1());

  //add new level1
  function addNewLevel1() {
    const upsertRecord: STMLevel1 = {
      ...newLevel1,
      createdAt: getAccurateNow().getTime(),
      updatedAt: getAccurateNow().getTime(),
    };
    changeMission((m) => applyUpsertStmLevel(m, { collection: "stmLevel1s", level: upsertRecord }));
    setNewLevel1(generateBlankStmLvl1()); //reset to blank new object
  }

  return (
    <>
      <label htmlFor="newObjNumbering">Numbering</label>&nbsp;
      <input
        id="newObjNumbering"
        type="text"
        onChange={(e) => {
          setNewLevel1({ ...newLevel1, numbering: e.target.value });
        }}
        value={newLevel1?.numbering}
        className={stmStyles.numberingField}
      />
      &nbsp;
      <label htmlFor="newObjName">Name</label>&nbsp;
      <input
        id="newObjName"
        type="text"
        onChange={(e) => {
          setNewLevel1({ ...newLevel1, name: e.target.value });
        }}
        value={newLevel1?.name}
        className={stmStyles.nameField}
      />
      &nbsp;
      <button
        type="button"
        className={adminCommon.buttonPrimary}
        onClick={() => {
          addNewLevel1();
        }}
      >
        <FontAwesomeIcon icon={faPlus} /> Add New Level1
      </button>
    </>
  );
};

/** Add new goal component */
const NewLevel2Fields: FunctionComponent<{
  level1Uuid: string;
  changeMission: ChangeMission;
}> = ({ level1Uuid, changeMission }) => {
  const [newLevel2, setNewLevel2] = useState<STMLevel2>(generateBlankStmLvl2());

  //add new goal
  function addNewLevel2() {
    const upsertRecord: STMLevel2 = {
      ...newLevel2,
      level1Uuid: level1Uuid,
      createdAt: getAccurateNow().getTime(),
      updatedAt: getAccurateNow().getTime(),
    };
    changeMission((m) => applyUpsertStmLevel(m, { collection: "stmLevel2s", level: upsertRecord }));
    setNewLevel2(generateBlankStmLvl2()); //reset to blank new object with new uuid
  }

  return (
    level1Uuid && (
      <>
        <label htmlFor="newLevel2Numbering">Lettering</label>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
        <input
          id="newLevel2Numbering"
          type="text"
          onChange={(e) => {
            setNewLevel2({ ...newLevel2, numbering: e.target.value });
          }}
          value={newLevel2.numbering}
          className={stmStyles.numberingField}
        />
        &nbsp;
        <label htmlFor="newLevel2Name">Name</label>&nbsp;
        <input
          id="newLevel2Name"
          type="text"
          onChange={(e) => {
            setNewLevel2({ ...newLevel2, name: e.target.value });
          }}
          value={newLevel2.name}
          className={stmStyles.nameField}
        />
        &nbsp;
        <button
          type="button"
          className={adminCommon.buttonPrimary}
          onClick={() => {
            addNewLevel2();
          }}
        >
          <FontAwesomeIcon icon={faPlus} /> Add New Level2 to Level1
        </button>
      </>
    )
  );
};

/** Add new level3 component */
const NewLevel3Fields: FunctionComponent<{
  level2Uuid: string;
  changeMission: ChangeMission;
}> = ({ level2Uuid, changeMission }) => {
  const [newLevel3, setNewLevel3] = useState<STMLevel3>(generateBlankStmLvl3());

  //add new level3
  function addNewLevel3() {
    const upsertRecord: STMLevel3 = {
      ...newLevel3,
      level2Uuid: level2Uuid,
      createdAt: getAccurateNow().getTime(),
      updatedAt: getAccurateNow().getTime(),
    };
    changeMission((m) => applyUpsertStmLevel(m, { collection: "stmLevel3s", level: upsertRecord }));
    setNewLevel3(generateBlankStmLvl3());
  }

  return (
    level2Uuid && (
      <>
        <label htmlFor="newLevel3Numbering">Numbering</label>&nbsp;
        <input
          id="newLevel3Numbering"
          type="text"
          onChange={(e) => {
            setNewLevel3({ ...newLevel3, numbering: e.target.value });
          }}
          value={newLevel3?.numbering}
          className={stmStyles.numberingField}
        />
        &nbsp;
        <label htmlFor="newLevel3Name">Name</label>&nbsp;
        <input
          id="newLevel3Name"
          type="text"
          onChange={(e) => {
            setNewLevel3({ ...newLevel3, name: e.target.value });
          }}
          value={newLevel3?.name}
          className={stmStyles.nameField}
        />
        &nbsp;
        <button
          type="button"
          className={adminCommon.buttonPrimary}
          onClick={() => {
            addNewLevel3();
          }}
        >
          <FontAwesomeIcon icon={faPlus} /> Add New Level3 to Level2
        </button>
      </>
    )
  );
};

export default STMEdit;
