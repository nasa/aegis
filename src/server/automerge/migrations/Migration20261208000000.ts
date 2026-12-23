import type { AutomergeMigration } from "server/automerge/migrations/types";

const SKIN_TONE_CODE_POINTS = new Set(["1f3fb", "1f3fc", "1f3fd", "1f3fe", "1f3ff"]);
/** People and children code points that make up the family ZWJ sequences. */
const FAMILY_MEMBER_CODE_POINTS = new Set(["1f468", "1f469", "1f9d1", "1f466", "1f467", "1f9d2"]);
const ZERO_WIDTH_JOINER = "200d";
/** 👥 Busts in Silhouette, which replaces every family emoji. */
const PEOPLE_ICON = "1f465";

/** Whether an icon is 👪 or a ZWJ sequence of family members, none of which have a Fluent SVG. */
function isFamilyIcon(codePoints: string[]): boolean {
  if (codePoints.length === 1) return codePoints[0] === "1f46a";
  const members = codePoints.filter((_, index) => index % 2 === 0);
  const joiners = codePoints.filter((_, index) => index % 2 === 1);
  return (
    codePoints.length % 2 === 1 &&
    joiners.every((codePoint) => codePoint === ZERO_WIDTH_JOINER) &&
    members.every((codePoint) => FAMILY_MEMBER_CODE_POINTS.has(codePoint))
  );
}

/** The icon value with skin tones removed and family emojis replaced, or the same value. */
function normalizeIcon<T extends string | null | undefined>(icon: T): T | string {
  if (!icon || !/^[0-9a-f]{4,6}(-[0-9a-f]{4,6})*$/i.test(icon)) return icon;
  const codePoints = icon
    .toLowerCase()
    .split("-")
    .filter((codePoint) => !SKIN_TONE_CODE_POINTS.has(codePoint));
  if (isFamilyIcon(codePoints)) return PEOPLE_ICON;
  const normalized = codePoints.join("-");
  return normalized === icon.toLowerCase() ? icon : normalized;
}

/**
 * Remove skin tones from every icon (`1f469-1f3fd-200d-1f680` becomes `1f469-200d-1f680`) and
 * replace family emojis with 👥 (`1f465`). Neither has a Fluent emoji SVG for every value.
 */
export const Migration20261208000000: AutomergeMigration = {
  version: 20261208000000,
  name: "normalize-emoji-icons",
  migrate: async (docHandle) => {
    docHandle.change((mission: Mission) => {
      const entitiesWithIcons: { icon?: string | null }[] = [
        ...Object.values(mission.stations ?? {}),
        ...Object.values(mission.pois ?? {}),
        ...Object.values(mission.actions ?? {}),
        ...Object.values(mission.actionTemplates ?? {}),
        ...Object.values(mission.assets ?? {}),
        ...Object.values(mission.rexes ?? {}).flatMap((rex) => rex?.posTypes ?? []),
      ];
      for (const entity of entitiesWithIcons) {
        if (!entity) continue;
        const normalized = normalizeIcon(entity.icon);
        if (normalized !== entity.icon) entity.icon = normalized;
      }
    });
  },
};
