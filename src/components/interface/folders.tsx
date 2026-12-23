import type { FunctionComponent, ReactNode, KeyboardEvent, MouseEvent } from "react";
import { useState, useRef, Children } from "react";
import styles from "./folders.module.css";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faFolder,
  faFolderOpen,
  faEllipsisV,
  faEdit,
  faTrashAlt,
  faFloppyDisk,
  faEye,
  faEyeSlash,
  faBan,
} from "@fortawesome/free-solid-svg-icons";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import {
  DndContext,
  useSensors,
  useSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  DragOverlay,
  pointerWithin,
} from "@dnd-kit/core";
import {
  thunkRenameFolder,
  thunkToggleFolderOpen,
  thunkToggleFolderVisible,
} from "store/thunk/thunkFolder";
import { useAppDispatch } from "utils/useAppDispatch";
import { deepEqual, refEqual, useAppSelector } from "utils/useAppSelector";
import { InLineEditInput } from "components/interface/form/globalFields";
import { validators } from "./form/formValidators";
import {
  getFolderInterface,
  setFolderInterfaceEditing,
  setFolderInterfaceNameValue,
} from "store/interface";
import Cookies from "js-cookie";
import { withMissionOp } from "client/automergeDocHandles";
import { opDeleteFolder } from "operations/op-folder";
import { SHARED_VISIBILITY_FOLDER_TYPES } from "operations/apply/apply-mission-folder";
import { clientLogger } from "utils/logging/clientLogger";
import { showNotificationDialog } from "components/notificationDialog";

/** Delete a folder from the mission doc and remove its saved open state from the cookie. */
export const deleteFolder = async (folderUuid: string): Promise<void> => {
  // Check whether the folder is in use before asking; declining the delete callback changes nothing.
  const inUseMessage = withMissionOp(opDeleteFolder, folderUuid, () => false);
  if (inUseMessage) {
    showNotificationDialog({ message: inUseMessage });
    return;
  }
  const confirmed = await showNotificationDialog({
    message: "Are you sure you want to delete this folder?",
    buttons: "okCancel",
  });
  if (!confirmed) return;
  // Check again, since a peer can add items to the folder while the dialog is open.
  let deleted = false;
  const inUseMessageAfterConfirm = withMissionOp(opDeleteFolder, folderUuid, () => {
    deleted = true;
    return true;
  });
  if (inUseMessageAfterConfirm) {
    showNotificationDialog({ message: inUseMessageAfterConfirm });
    return;
  }
  if (!deleted) return;

  // Remove folder state from cookie
  try {
    const cookieKey = "AEGIS_Folders_Interface";
    const existingStates = Cookies.get(cookieKey);
    if (existingStates) {
      const parsedStates = JSON.parse(existingStates);
      delete parsedStates[folderUuid];
      Cookies.set(cookieKey, JSON.stringify(parsedStates), { path: "/" });
    }
  } catch (error) {
    clientLogger.error(
      {
        logId: "folders:removeFolderStateFromCookie:failedToRemoveFolderStateFromCookie",
        logValue: "Error removing folder state from cookie",
      },
      error instanceof Error ? error : new Error(String(error))
    );
  }
};

/** Generic draggable item component */
const DraggableItem = ({
  itemUuid,
  children,
  canEdit = false,
}: {
  itemUuid: string;
  children: ReactNode;
  canEdit?: boolean;
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: itemUuid,
    disabled: !canEdit,
  });

  // This is to prevent dnd-kit from initiating a drag when clicking on interactive elements within the draggable item.
  const handlePointerDown = (e: React.PointerEvent) => {
    if (
      e.target instanceof HTMLElement &&
      (e.target.closest("button") ||
        e.target.closest("input") ||
        e.target.closest("select") ||
        e.target.closest("textarea") ||
        e.target.closest('[role="menuitem"]'))
    ) {
      e.stopPropagation();
    }
  };

  return (
    <div
      ref={setNodeRef}
      {...(canEdit ? listeners : {})}
      {...(canEdit ? attributes : {})}
      className={`${styles.draggableItem} ${isDragging ? styles.isDragging : ""}`}
      onPointerDownCapture={handlePointerDown}
    >
      {children}
    </div>
  );
};

/** Add FolderMenu component before FolderComponent */
const FolderMenu: FunctionComponent<{
  folder: Folder;
  folderInterface: FolderInterface;
  handleCancel: (e: MouseEvent) => void;
}> = ({ folder, folderInterface, handleCancel }) => {
  const dispatch = useAppDispatch();
  const dialogRef = useRef(null);
  const menuRef = useRef(null);
  const folderUuid = folder.uuid;

  const handleMenuOpen = (e: MouseEvent) => {
    const x = e.clientX + 5;
    menuRef.current.style.left = `${x}px`;
    menuRef.current.style.top = `${e.clientY}px`;
  };

  return (
    <>
      <dialog
        ref={dialogRef}
        className={styles.menuContainer}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dialogRef.current?.close();
        }}
      >
        <div ref={menuRef} className={styles.menu}>
          {SHARED_VISIBILITY_FOLDER_TYPES.includes(folder.type) && (
            <div
              className={styles.menuItem}
              onClick={(e) => {
                e.stopPropagation();
                dispatch(setFolderInterfaceEditing({ folderUuid, editing: false }));
                dispatch(thunkToggleFolderVisible({ folderUuid }));
                dialogRef.current?.close();
              }}
            >
              <div className={styles.menuItemIcon}>
                <FontAwesomeIcon icon={folder.visible ? faEyeSlash : faEye} size="sm" />
              </div>
              <div className={styles.menuItemText}>
                {folder.visible ? "Hide" : "Show"} Folder Contents on Map
              </div>
            </div>
          )}
          {!folderInterface.editing ? (
            <div
              className={styles.menuItem}
              onClick={(e) => {
                e.stopPropagation();
                dispatch(
                  setFolderInterfaceEditing({
                    folderUuid,
                    editing: true,
                    folderName: folder.name,
                  })
                );
                dialogRef.current?.close();
              }}
            >
              <div className={styles.menuItemIcon}>
                <FontAwesomeIcon icon={faEdit} size="sm" />
              </div>
              <div className={styles.menuItemText}>Rename Folder</div>
            </div>
          ) : (
            <div
              className={styles.menuItem}
              onClick={(e) => {
                e.stopPropagation();
                dialogRef.current?.close();
                handleCancel(e);
              }}
            >
              <div className={styles.menuItemIcon}>
                <FontAwesomeIcon icon={faBan} size="sm" />
              </div>
              <div className={styles.menuItemText}>Cancel</div>
            </div>
          )}
          <div
            className={styles.menuItem}
            onClick={(e) => {
              e.stopPropagation();
              deleteFolder(folderUuid);
              dialogRef.current?.close();
            }}
          >
            <div className={styles.menuItemIcon}>
              <FontAwesomeIcon icon={faTrashAlt} size="sm" />
            </div>
            <div className={styles.menuItemText}>Delete Folder</div>
          </div>
        </div>
      </dialog>

      <FontAwesomeIcon
        icon={faEllipsisV}
        size="sm"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleMenuOpen(e);
          dialogRef.current?.showModal();
        }}
        style={{ width: "15px", color: "var(--grey5)", outline: "none" }}
        tabIndex={0}
      />
    </>
  );
};

/** Generic folder component */
const FolderComponent = ({
  folder,
  folderInterface,
  folders,
  itemUuids,
  itemsToFolders,
  renderItem,
  hideMenu,
}: {
  folder: Folder;
  folderInterface: FolderInterface;
  folders: Folder[];
  itemUuids: string[];
  itemsToFolders: Record<string, string>;
  renderItem: (props: FolderItemProps) => ReactNode;
  hideMenu: boolean;
}): JSX.Element => {
  const dispatch = useAppDispatch();
  const editPerms = useAppSelector((state) => state.user.missionPerms.permissions.edit, refEqual);
  const showButtons = useAppSelector(
    (state) => state.user.missionPerms.permissions.edit && state.mission.isInEditMode,
    refEqual
  );

  const showMenu = !hideMenu && showButtons;

  const { isOver, setNodeRef } = useDroppable({
    id: folder.uuid,
  });

  const folderContents = itemUuids.filter((itemUuid) => itemsToFolders[itemUuid] === folder.uuid);

  const handleFolderClick = (e: MouseEvent) => {
    // Only toggle if clicking the folder area, not the menu or input
    if (
      !(e.target as HTMLElement).closest(".folderMenu") &&
      !(e.target as HTMLElement).closest(".folderNameInput")
    ) {
      dispatch(thunkToggleFolderOpen({ folderUuid: folder.uuid }));
    }
  };

  const handleKeystroke = (newName: string) => {
    if (newName !== folderInterface.editingNameValue) {
      dispatch(setFolderInterfaceNameValue({ folderUuid: folder.uuid, editingNameValue: newName }));
    }
  };

  const handleCancelEdit = (e: MouseEvent) => {
    e.stopPropagation();
    dispatch(setFolderInterfaceNameValue({ folderUuid: folder.uuid, editingNameValue: null }));
    dispatch(setFolderInterfaceEditing({ folderUuid: folder.uuid, editing: false }));
  };

  const handleSaveEdit = (e: KeyboardEvent<HTMLDivElement> | MouseEvent) => {
    e.stopPropagation();
    dispatch(
      thunkRenameFolder({
        folderUuid: folder.uuid,
        name: folderInterface.editingNameValue ?? folder.name,
      })
    );
  };

  return (
    <div
      ref={setNodeRef}
      className={`${styles.folderContainer} ${isOver ? styles.droppable : ""} ${
        !folder.visible ? styles.folderHidden : ""
      }`}
    >
      <div className={styles.folder} onClick={handleFolderClick}>
        <div className={styles.folderLeft}>
          <FontAwesomeIcon
            icon={folderInterface.isOpen ? faFolderOpen : faFolder}
            className={styles.folderIcon}
          />
          <div
            className={styles.folderName}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSaveEdit(e);
            }}
          >
            <InLineEditInput
              value={folderInterface.editingNameValue || folder.name}
              editing={folderInterface.editing}
              styleContainer={{ width: "100%" }}
              fieldProps={{
                name: "folderName",
                ariaLabel: "Drag/drop items to folder",
                className: styles.folderNameInput,
                validators: [
                  validators.required,
                  validators.maxLength(24),
                  validators.mustBeUnique(folders.map((f) => f.name)),
                ],
              }}
              onSubmit={handleKeystroke}
            />
          </div>
        </div>
        <div className={styles.folderMenu}>
          {editPerms && folderInterface.editing && (
            <button
              onClick={(e) => {
                handleSaveEdit(e);
              }}
              className={styles.saveButton}
            >
              <FontAwesomeIcon icon={faFloppyDisk} size="lg" />
            </button>
          )}
          {showMenu && (
            <FolderMenu
              folder={folder}
              folderInterface={folderInterface}
              handleCancel={handleCancelEdit}
            />
          )}
        </div>
      </div>

      {folderInterface.isOpen && folderContents.length > 0 && (
        <div className={styles.folderContents}>
          {folderContents.map((itemUuid) => (
            <DraggableItem key={itemUuid} itemUuid={itemUuid} canEdit={showButtons}>
              {renderItem({ itemUuid, isDragging: false, first: false })}
            </DraggableItem>
          ))}
        </div>
      )}
    </div>
  );
};

/** Root droppable area component */
const RootDroppableArea: FunctionComponent<{ children: ReactNode; canEdit: boolean }> = ({
  children,
  canEdit,
}) => {
  const { isOver, setNodeRef } = useDroppable({
    id: "root-area",
    disabled: !canEdit,
  });

  // Check if children have been passed in, ignoring empty JSX elements and stuff
  const hasRealChildren = Children.toArray(children).some((child) => {
    return Boolean(child) && child !== "";
  });

  // Don't render if no edit permissions and no real children
  if (!canEdit && !hasRealChildren) {
    return null;
  }

  return (
    <div
      ref={setNodeRef}
      className={`${styles.rootDroppableArea} ${isOver && canEdit ? styles.droppable : ""}`}
    >
      {children}
    </div>
  );
};

/** Main Folders component */
export const FolderOrganizer = ({
  itemUuids,
  renderItem,
  folders,
  itemsToFolders,
  setItemFolder,
  hideMenu = false,
}: {
  itemUuids: string[];
  renderItem: (props: FolderItemProps) => ReactNode;
  folders: Folder[];
  itemsToFolders: Record<string, string>;
  setItemFolder: (params: { uuid: string; folderUuid: string | null }) => void;
  hideMenu?: boolean;
}): JSX.Element => {
  const dispatch = useAppDispatch();
  const foldersInterface = useAppSelector((state) => state.interface.foldersInterface, deepEqual);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const canEdit = useAppSelector(
    (state) => state.user.missionPerms.permissions.edit && state.mission.isInEditMode,
    refEqual
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5, // 5px movement activation threshold
      },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over) {
      const activeId = active.id as string;
      const overId = over.id as string;

      // Check if being dropped in root area
      if (overId === "root-area") {
        // Set the poi's folder to null
        setItemFolder({ uuid: activeId, folderUuid: null });
      } else if (activeId !== overId) {
        // Associate item with folder
        setItemFolder({ uuid: activeId, folderUuid: overId });
        const overFolder = folders.find((folder) => folder.uuid === overId);
        if (overFolder && !getFolderInterface(foldersInterface, overId).isOpen) {
          dispatch(thunkToggleFolderOpen({ folderUuid: overId }));
        }
      }
    }

    setActiveDragId(null);
  };

  // Get unassociated items
  const unassociatedItems = itemUuids.filter((itemUuid) => !itemsToFolders[itemUuid]);

  // Find the active item for the drag overlay
  const activeItem = activeDragId ? itemUuids.find((itemUuid) => itemUuid === activeDragId) : null;

  // Sort folders alphabetically by name
  const sortedFolders = [...folders].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );

  return (
    <DndContext
      sensors={sensors}
      onDragEnd={handleDragEnd}
      onDragStart={handleDragStart}
      collisionDetection={pointerWithin} // This better handles things of all sizes being dragged (like expanded EVA items)
    >
      <div className={styles.rootArea}>
        {/* Render folders */}
        {sortedFolders.map((folder) => {
          const folderInterface = getFolderInterface(foldersInterface, folder.uuid);

          return (
            <FolderComponent
              key={folder.uuid}
              folder={folder}
              folderInterface={folderInterface}
              folders={folders}
              itemUuids={itemUuids}
              itemsToFolders={itemsToFolders}
              renderItem={renderItem}
              hideMenu={hideMenu}
            />
          );
        })}

        {/* Render unassociated items in root area */}
        <RootDroppableArea canEdit={canEdit}>
          {unassociatedItems.length === 0 && canEdit && Object.keys(itemsToFolders).length > 0 && (
            <div className={styles.dropHint}>Drag here to remove item from folder</div>
          )}
          {unassociatedItems.map((itemUuid, index) => (
            <DraggableItem key={itemUuid} itemUuid={itemUuid} canEdit={canEdit}>
              {renderItem({ itemUuid, isDragging: false, first: index === 0 })}
            </DraggableItem>
          ))}
        </RootDroppableArea>
      </div>

      {/* Drag Overlay */}
      <DragOverlay>
        {activeItem ? (
          <div className={styles.dragOverlay}>
            {renderItem({ itemUuid: activeItem, isDragging: true, first: true })}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
