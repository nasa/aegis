/**
 * emojiScan.ts
 *
 * Read-only scan of every mission document for icon values that do not have a Fluent emoji SVG,
 * that carry a skin tone, or that are stored as literal emoji characters. Walks the whole document
 * and checks every string property whose name contains "icon". Writes
 * `.local/emoji-scan-<timestamp>-occurrences.csv` (one row per icon field),
 * `.local/emoji-scan-<timestamp>-values.csv` (one row per distinct value) and a JSON report.
 * Does NOT modify any document.
 *
 * Build: npm run automerge:emojiScan:build
 * Run:   npm run automerge:emojiScan:run
 * Full:  npm run automerge:emojiScan
 */
import dotenv from "dotenv";
dotenv.config({ override: true, quiet: true });
import fs from "fs";
import path from "node:path";
import { createRequire } from "node:module";
import { isValidAutomergeUrl, Repo } from "@automerge/automerge-repo/slim";
import type { DocHandle, StorageAdapterInterface } from "@automerge/automerge-repo/slim";
import { PostgresStorageAdapter } from "server/automerge/automerge-storage-adapter-postgres";
import pg from "pg";
import { automergeWasmBase64 } from "@automerge/automerge/automerge.wasm.base64.js";
import { initializeBase64Wasm } from "@automerge/automerge/slim";
import { serverLogger } from "utils/logging/serverLogger";
import { getAutomergeDocListing } from "server/express/routes/docListing";
import { MikroORM } from "@mikro-orm/postgresql";
import config from "server/database/mikro-orm.config";
import { globalValues } from "server/express/global";

initializeBase64Wasm(automergeWasmBase64);

const require = createRequire(import.meta.url);

/** Values drawn from AEGIS images rather than emojis (see `getCustomEmoji`). */
const CUSTOM_ICON_VALUES = new Set(["station", "landerIcon", "astronaut"]);
const UNIFIED_HEX_PATTERN = /^[0-9a-f]{4,6}(-[0-9a-f]{4,6})*$/i;
const SKIN_TONE_CODE_POINTS = new Set(["1f3fb", "1f3fc", "1f3fd", "1f3fe", "1f3ff"]);
const VARIATION_SELECTOR_16 = "fe0f";

/** How an icon value renders today. */
type IconStatus =
  | "ok"
  | "custom"
  | "skinTone"
  | "skinToneBaseMissing"
  | "missing"
  | "literalOk"
  | "literalMissing"
  | "invalid";

/** One icon field in one document. */
type IconOccurrence = {
  missionId: number;
  missionName: string;
  collection: string;
  entityUuid: string;
  entityName: string;
  fieldPath: string;
  value: string;
  status: IconStatus;
};

/** Every occurrence of one distinct icon value. */
type IconValueSummary = {
  value: string;
  unified: string;
  character: string;
  emojiMartName: string;
  inPicker: boolean;
  status: IconStatus;
  suggestedReplacement: string;
  occurrences: number;
  missionIds: Set<number>;
  collections: Set<string>;
};

const fluentCodePoints = new Set(
  Object.keys(require("@iconify-json/fluent-emoji-flat/chars.json") as Record<string, string>).map(
    (codePoints) => codePoints.toLowerCase()
  )
);

const emojiMartNamesByUnified = new Map<string, string>();
const emojiMartData = require("@emoji-mart/data") as {
  emojis: Record<string, { name: string; skins: { unified: string }[] }>;
};
for (const emoji of Object.values(emojiMartData.emojis)) {
  for (const skin of emoji.skins) {
    emojiMartNamesByUnified.set(removeVariationSelectors(skin.unified.toLowerCase()), emoji.name);
  }
}

function removeVariationSelectors(unified: string): string {
  return unified
    .split("-")
    .filter((codePoint) => codePoint !== VARIATION_SELECTOR_16)
    .join("-");
}

function removeSkinTones(unified: string): string {
  return unified
    .split("-")
    .filter((codePoint) => !SKIN_TONE_CODE_POINTS.has(codePoint))
    .join("-");
}

function toUnified(value: string): string {
  if (UNIFIED_HEX_PATTERN.test(value)) return value.toLowerCase();
  return Array.from(value)
    .map((character) => character.codePointAt(0)!.toString(16))
    .join("-");
}

function toCharacter(unified: string): string {
  try {
    return String.fromCodePoint(...unified.split("-").map((codePoint) => parseInt(codePoint, 16)));
  } catch {
    return "";
  }
}

function classify(value: string): { status: IconStatus; unified: string; replacement: string } {
  if (CUSTOM_ICON_VALUES.has(value)) return { status: "custom", unified: "", replacement: "" };
  const isHex = UNIFIED_HEX_PATTERN.test(value);
  const unified = removeVariationSelectors(toUnified(value));
  if (!/^[0-9a-f]+(-[0-9a-f]+)*$/.test(unified)) {
    return { status: "invalid", unified, replacement: "" };
  }
  const hasSkinTone = unified.split("-").some((codePoint) => SKIN_TONE_CODE_POINTS.has(codePoint));
  if (hasSkinTone) {
    const base = removeSkinTones(unified);
    return fluentCodePoints.has(base)
      ? { status: "skinTone", unified, replacement: base }
      : { status: "skinToneBaseMissing", unified, replacement: "" };
  }
  const hasSvg = fluentCodePoints.has(unified);
  if (!isHex) {
    return hasSvg
      ? { status: "literalOk", unified, replacement: unified }
      : { status: "literalMissing", unified, replacement: "" };
  }
  return hasSvg
    ? { status: "ok", unified, replacement: "" }
    : { status: "missing", unified, replacement: "" };
}

/** Collect every string property whose name contains "icon", with the nearest entity context. */
function collectIcons(
  node: unknown,
  pathParts: string[],
  context: { collection: string; entityUuid: string; entityName: string },
  found: { fieldPath: string; value: string; context: typeof context }[]
): void {
  if (node === null || typeof node !== "object") return;
  if (node instanceof Uint8Array) return;
  const record = node as Record<string, unknown>;
  const nextContext = { ...context };
  if (typeof record.uuid === "string") nextContext.entityUuid = record.uuid;
  if (typeof record.name === "string") nextContext.entityName = record.name;
  for (const [key, child] of Object.entries(record)) {
    const childPath = [...pathParts, key];
    const childContext =
      pathParts.length === 0 ? { collection: key, entityUuid: "", entityName: "" } : nextContext;
    if (typeof child === "string" && /icon/i.test(key)) {
      if (child)
        found.push({ fieldPath: childPath.join("."), value: child, context: childContext });
    } else if (typeof child === "object") {
      collectIcons(child, childPath, childContext, found);
    }
  }
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

const dbPool: pg.Pool = new pg.Pool({
  user: "postgres",
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASS,
  port: 5432,
});
const storageAdapter: StorageAdapterInterface = new PostgresStorageAdapter(
  "automerge_native_db",
  dbPool
);
const automergeRepo = new Repo({ storage: storageAdapter });

const getORM = async () => {
  globalValues.orm = await MikroORM.init(config);
};

getORM()
  .then(async () => {
    const allDocListings: AutomergeDocListing[] = await getAutomergeDocListing();
    const occurrences: IconOccurrence[] = [];
    const failedMissionIds: number[] = [];

    for (const docListing of allDocListings) {
      if (!isValidAutomergeUrl(docListing.automergeUrl)) continue;
      const docHandle: DocHandle<Mission> = await automergeRepo.find(docListing.automergeUrl);
      await docHandle.whenReady();
      const doc = docHandle.doc();
      if (!doc) {
        failedMissionIds.push(docListing.missionId);
        serverLogger.error(
          {
            logId: "automerge-emoji-scan:emojiScanRunner:couldNotLoadMissionDocument",
            logValue: `Could not load doc for mission ${docListing.missionId}`,
          },
          new Error(`Could not load doc for mission ${docListing.missionId}`)
        );
        continue;
      }
      const found: Parameters<typeof collectIcons>[3] = [];
      collectIcons(doc, [], { collection: "", entityUuid: "", entityName: "" }, found);
      for (const { fieldPath, value, context } of found) {
        occurrences.push({
          missionId: docListing.missionId,
          missionName: doc.name,
          collection: context.collection,
          entityUuid: context.entityUuid,
          entityName: context.entityName,
          fieldPath,
          value,
          status: classify(value).status,
        });
      }
    }

    const summaries = new Map<string, IconValueSummary>();
    for (const occurrence of occurrences) {
      let summary = summaries.get(occurrence.value);
      if (!summary) {
        const { status, unified, replacement } = classify(occurrence.value);
        summary = {
          value: occurrence.value,
          unified,
          character: unified ? toCharacter(unified) : "",
          emojiMartName: emojiMartNamesByUnified.get(unified) ?? "",
          inPicker: emojiMartNamesByUnified.has(unified),
          status,
          suggestedReplacement: replacement,
          occurrences: 0,
          missionIds: new Set(),
          collections: new Set(),
        };
        summaries.set(occurrence.value, summary);
      }
      summary.occurrences++;
      summary.missionIds.add(occurrence.missionId);
      summary.collections.add(occurrence.collection);
    }
    const sortedSummaries = [...summaries.values()].sort(
      (a, b) => a.status.localeCompare(b.status) || b.occurrences - a.occurrences
    );

    const reportDir = path.resolve(".local");
    if (!fs.existsSync(reportDir)) fs.mkdirSync(reportDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const basePath = path.join(reportDir, `emoji-scan-${timestamp}`);

    fs.writeFileSync(
      `${basePath}-occurrences.csv`,
      "\uFEFF" +
        toCsv(
          [
            "status",
            "value",
            "character",
            "missionId",
            "missionName",
            "collection",
            "entityName",
            "entityUuid",
            "fieldPath",
          ],
          occurrences
            .filter((o) => o.status !== "ok" && o.status !== "custom")
            .map((o) => [
              o.status,
              o.value,
              summaries.get(o.value)!.character,
              o.missionId,
              o.missionName,
              o.collection,
              o.entityName,
              o.entityUuid,
              o.fieldPath,
            ])
        ),
      "utf8"
    );
    fs.writeFileSync(
      `${basePath}-values.csv`,
      "\uFEFF" +
        toCsv(
          [
            "status",
            "value",
            "unified",
            "character",
            "emojiMartName",
            "inPicker",
            "suggestedReplacement",
            "occurrences",
            "missionCount",
            "collections",
          ],
          sortedSummaries.map((s) => [
            s.status,
            s.value,
            s.unified,
            s.character,
            s.emojiMartName,
            s.inPicker,
            s.suggestedReplacement,
            s.occurrences,
            s.missionIds.size,
            [...s.collections].join(" "),
          ])
        ),
      "utf8"
    );

    const countsByStatus: Record<string, { values: number; occurrences: number }> = {};
    for (const summary of sortedSummaries) {
      countsByStatus[summary.status] ??= { values: 0, occurrences: 0 };
      countsByStatus[summary.status].values++;
      countsByStatus[summary.status].occurrences += summary.occurrences;
    }
    fs.writeFileSync(
      `${basePath}.json`,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          missionsScanned: allDocListings.length,
          failedMissionIds,
          countsByStatus,
          values: sortedSummaries.map((s) => ({
            ...s,
            missionIds: [...s.missionIds],
            collections: [...s.collections],
          })),
        },
        null,
        2
      ),
      "utf8"
    );

    serverLogger.info({
      logId: "automerge-emoji-scan:emojiScanRunner:emojiScanCompleteWithReportPath",
      logValue: `Emoji scan complete: ${occurrences.length} icon field(s) across ${allDocListings.length} mission(s). ${JSON.stringify(countsByStatus)} Reports: ${basePath}*`,
    });
    process.exitCode = 0;
    process.exit();
  })
  .catch((err: unknown) => {
    serverLogger.error(
      {
        logId: "automerge-emoji-scan:emojiScanRunner:unhandledErrorInEmojiScanRunner",
        logValue: "Unhandled error in emoji scan runner",
      },
      err instanceof Error ? err : new Error(String(err))
    );
    process.exitCode = 1;
    process.exit();
  });
