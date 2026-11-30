import type { Node } from "react-checkbox-tree";
import CheckboxTree from "react-checkbox-tree";
import type { FunctionComponent } from "react";
import { useCallback, useMemo, useState } from "react";
import { deepEqual } from "utils/useAppSelector";
import stmStyles from "./stm-legacy-selector.module.css";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faCaretRight } from "@fortawesome/free-solid-svg-icons";
import "react-checkbox-tree/lib/react-checkbox-tree.css";
import { STM_Coverage } from "./stm-legacy-coverage";
import { applyUpdateActionByField } from "operations/apply/apply-action";
import { withMissionChange } from "client/automergeDocHandles";
import { useMissionDocSelector } from "utils/useDocSelector";
import {
  selectStmLevel1s,
  selectStmLevel2s,
  selectStmLevel3s,
  EMPTY_DOC_LIST,
} from "store/selectors";

const EMPTY_STM_TREE_NODES: Node[] = [];

const STMSelector: FunctionComponent<{
  editMode: boolean;
  stmPriorities: StmPriorities;
  actionUuid: string;
}> = ({ editMode, stmPriorities, actionUuid }) => {
  const partialMission = useMissionDocSelector(
    (mission) => ({
      stmLevel1Name: mission.stmLevel1Name,
      stmLevel2Name: mission.stmLevel2Name,
      stmLevel3Name: mission.stmLevel3Name,
      stmLevel1Enabled: mission.stmLevel1Enabled,
    }),
    deepEqual
  );

  const allSTMLevel1: STMLevel1[] =
    useMissionDocSelector((mission) => selectStmLevel1s(mission), deepEqual) ?? EMPTY_DOC_LIST;
  const allSTMLevel2: STMLevel2[] =
    useMissionDocSelector((mission) => selectStmLevel2s(mission), deepEqual) ?? EMPTY_DOC_LIST;
  const allSTMLevel3: STMLevel3[] =
    useMissionDocSelector((mission) => selectStmLevel3s(mission), deepEqual) ?? EMPTY_DOC_LIST;

  const stmUuids = [];
  if (stmPriorities) {
    for (const [key, __] of Object.entries(stmPriorities)) {
      stmUuids.push(key);
    }
  }

  const changeSTMPriority = useCallback(
    (stmUuid: string, priority: number) => {
      const newStmPriorities: StmPriorities = stmPriorities ? { ...stmPriorities } : {};
      // if newStmPriorities already contains the stmUuid, remove it
      if (newStmPriorities[stmUuid] === priority) {
        delete newStmPriorities[stmUuid];
      } else {
        newStmPriorities[stmUuid] = priority;
      }
      withMissionChange((m) =>
        applyUpdateActionByField(m, {
          actionUuid,
          fieldName: "stmPriorities",
          value: newStmPriorities,
        })
      );
    },
    [actionUuid, stmPriorities]
  );

  //build the stm tree
  const builtStmTree = useMemo<{ nodes: Node[]; expandedList: string[] } | null>(() => {
    if (allSTMLevel3?.length > 0 && allSTMLevel2 && allSTMLevel3) {
      // build the expanded list to include all nodes so expanded by default
      const newExpandedList: string[] = [];
      const stmTree: Node[] = [];
      for (const level1 of allSTMLevel1) {
        newExpandedList.push(level1.uuid);
        const level1Node: Node = {
          value: level1.uuid,
          label: (
            <>
              <span className={stmStyles.stmHeading}>
                {partialMission?.stmLevel1Name} {level1.numbering}
              </span>{" "}
              -{" "}
              <span data-tooltip-id="aegis-tooltip" data-tooltip-content={level1.name}>
                {level1.name}
              </span>
            </>
          ),
          className: `${stmStyles.stmText}`,
          children: [],
          title: level1.name,
        };
        const objLevel2s: STMLevel2[] = allSTMLevel2.filter(
          (level2) => level2.level1Uuid === level1.uuid
        );
        const level1Children: Node[] = [];
        for (const level2 of objLevel2s) {
          newExpandedList.push(level2.uuid);
          const level2Node: Node = {
            value: level2.uuid,
            label: (
              <>
                <span className={stmStyles.stmHeading}>
                  {partialMission?.stmLevel2Name}{" "}
                  {partialMission?.stmLevel1Enabled && level1.numbering}
                  {level2.numbering}
                </span>{" "}
                -{" "}
                <span data-tooltip-id="aegis-tooltip" data-tooltip-content={level2.name}>
                  {level2.name}
                </span>
              </>
            ),
            className: `${stmStyles.stmText}`,
            children: [],
            title: level2.name,
          };
          const objLevel3s: STMLevel3[] = allSTMLevel3.filter(
            (level3) => level3.level2Uuid === level2.uuid
          );
          const level2Children: Node[] = [];
          for (const level3 of objLevel3s) {
            newExpandedList.push(level3.uuid);
            const priority: number = stmPriorities ? stmPriorities[level3?.uuid] || null : null;
            const level3Node: Node = {
              value: level3.uuid,
              label: (
                <STMLabelLevel3
                  level1={level1}
                  level2={level2}
                  level3={level3}
                  priority={priority}
                  changeSTMPriority={changeSTMPriority}
                  mission={partialMission}
                />
              ),
              className: `${stmStyles.stmText}`,
              title: level3.name,
            };
            level2Children.push(level3Node);
          }
          level2Node.children = level2Children;
          level1Children.push(level2Node);
        }
        level1Node.children = level1Children;
        stmTree.push(level1Node);
      }
      newExpandedList.push("root"); //expand the root node
      return {
        nodes: [
          {
            value: "root",
            label: <span className={stmStyles.stmHeading}>All STM Items</span>,
            children: partialMission?.stmLevel1Enabled ? stmTree : stmTree[0].children, // hide level 1 if not enabled
            className: `${stmStyles.stmText}`,
          } as Node,
        ],
        expandedList: newExpandedList,
      };
    }
    return null;
  }, [allSTMLevel3, allSTMLevel2, allSTMLevel1, stmPriorities, changeSTMPriority, partialMission]);
  const stmTreeNodes = builtStmTree?.nodes ?? EMPTY_STM_TREE_NODES;

  const [expanded, setExpanded] = useState<string[]>(() => builtStmTree?.expandedList ?? []); //array of values at the parent levels that are expanded

  //expand every node each time the tree is rebuilt
  const builtExpandedList = builtStmTree?.expandedList ?? null;
  const [syncedExpandedList, setSyncedExpandedList] = useState(builtExpandedList);
  if (!deepEqual(syncedExpandedList, builtExpandedList)) {
    setSyncedExpandedList(builtExpandedList);
    if (builtExpandedList) setExpanded(builtExpandedList);
  }

  return (
    <>
      {editMode ? (
        <CheckboxTree
          id="stm-selector-tree"
          nodes={stmTreeNodes}
          expanded={expanded}
          checkModel="leaf" //only leaf nodes can be checked, ie investigations
          onExpand={(newExpanded) => setExpanded(newExpanded)}
          showNodeIcon={false}
          onClick={() => {}} // needed or component dies
          icons={{
            expandClose: <FontAwesomeIcon className="rct-icon" icon={faCaretRight} />,
            expandOpen: <FontAwesomeIcon className="rct-icon" icon={faCaretDown} />,
          }}
        />
      ) : (
        <div>
          <STM_Coverage stmUuidsByActionUuid={[stmUuids]} horizontal={true} />
        </div>
      )}
    </>
  );
};

export default STMSelector;

const STMLabelLevel3: FunctionComponent<{
  level1: STMLevel1;
  level2: STMLevel2;
  level3: STMLevel3;
  priority: number;
  changeSTMPriority: Function;
  mission: { stmLevel3Name: string; stmLevel1Enabled: boolean };
}> = ({ level1, level2, level3, priority, changeSTMPriority, mission }) => {
  const changePriority = useCallback(
    (priority: number) => {
      changeSTMPriority(level3.uuid, priority);
    },
    [changeSTMPriority, level3.uuid]
  );

  const priorityClass = (buttonPriority: number) => {
    switch (buttonPriority) {
      case 1:
        return stmStyles.toggleLeft;
      case 2:
        return stmStyles.toggleMiddle;
      case 3:
        return stmStyles.toggleRight;
      default:
        return "";
    }
  };

  return (
    <span className={stmStyles.stmLevel3Container}>
      <span
        className={stmStyles.toggleContainer}
        data-tooltip-id="aegis-tooltip"
        data-tooltip-content="STM Priority"
      >
        <span
          className={`${priorityClass(1)} ${priority === 1 ? stmStyles.toggleSelected : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            changePriority(1);
          }}
        >
          H
        </span>

        <span
          className={`${priorityClass(2)} ${priority === 2 ? stmStyles.toggleSelected : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            changePriority(2);
          }}
        >
          M
        </span>
        <span
          className={`${priorityClass(3)} ${priority === 3 ? stmStyles.toggleSelected : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            changePriority(3);
          }}
        >
          L
        </span>
      </span>
      <span className={stmStyles.stmHeading}>
        {mission?.stmLevel3Name} {mission?.stmLevel1Enabled && level1.numbering}
        {level2.numbering}
        {level3.numbering} -{" "}
      </span>
      <span data-tooltip-id="aegis-tooltip" data-tooltip-content={level3.name}>
        {level3.name}
      </span>
    </span>
  );
};
