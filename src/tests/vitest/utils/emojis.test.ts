import emojiPickerData from "@emoji-mart/data";
import type { EmojiMartData } from "@emoji-mart/data";
import {
  buildFluentEmojiSvgIndex,
  emojiToUnified,
  findFluentEmojiSvgUrl,
  getCustomEmoji,
  getEmojiMartIdsWithoutFluentEmojiSvg,
  getFluentEmojiSvg,
  isUnifiedHex,
  PICK_AN_ICON,
  removeSkinTones,
} from "utils/emojis";

describe("getCustomEmoji", () => {
  it("should return the correct custom emoji path and alt text", () => {
    expect(getCustomEmoji("station")).toEqual({
      src: "/images/station.svg",
      alt: "Station",
    });
    expect(getCustomEmoji("landerIcon")).toEqual({
      src: "/images/lander.svg",
      alt: "Lander",
    });
    expect(getCustomEmoji("astronaut")).toEqual({
      src: "/images/astronaut_outline.svg",
      alt: "Astronaut",
    });
  });

  it("should return undefined for invalid input", () => {
    expect(getCustomEmoji("not-an-emoji")).toEqual(undefined);
  });
});

describe("isUnifiedHex", () => {
  it("accepts single and dashed hex code points in either case", () => {
    expect(isUnifiedHex("1f680")).toBe(true);
    expect(isUnifiedHex("1F9D1-200D-1F680")).toBe(true);
    expect(isUnifiedHex("00a9-fe0f")).toBe(true);
  });

  it("rejects literal emoji characters and malformed values", () => {
    expect(isUnifiedHex("🚀")).toBe(false);
    expect(isUnifiedHex("")).toBe(false);
    expect(isUnifiedHex("1f680-")).toBe(false);
    expect(isUnifiedHex("station")).toBe(false);
    expect(isUnifiedHex("add")).toBe(false);
    expect(isUnifiedHex("1")).toBe(false);
    expect(isUnifiedHex("1f600-1")).toBe(false);
  });
});

describe("emojiToUnified", () => {
  it("lowercases hex values and converts literal characters to code points", () => {
    expect(emojiToUnified("1F7E0")).toBe("1f7e0");
    expect(emojiToUnified("1f9d1-200d-1f680")).toBe("1f9d1-200d-1f680");
    expect(emojiToUnified("🚀")).toBe("1f680");
    expect(emojiToUnified("🧑‍🚀")).toBe("1f9d1-200d-1f680");
    expect(emojiToUnified("❤️")).toBe("2764-fe0f");
    expect(emojiToUnified("")).toBe("");
  });
});

describe("findFluentEmojiSvgUrl", () => {
  // Generated code points never contain fe0f.
  const svgIndex = buildFluentEmojiSvgIndex(
    "/fluent/",
    "1f602 2764 2764-200d-1f525 1f9d1-200d-1f680 1F534"
  );

  it("indexes one entry per code point", () => {
    expect(svgIndex.size).toBe(5);
  });

  it("matches exact unified values", () => {
    expect(findFluentEmojiSvgUrl("1f602", svgIndex)).toBe("/fluent/1f602.svg");
    expect(findFluentEmojiSvgUrl("2764", svgIndex)).toBe("/fluent/2764.svg");
  });

  it("finds one file for a ZWJ sequence instead of its parts", () => {
    expect(findFluentEmojiSvgUrl("1f9d1-200d-1f680", svgIndex)).toBe(
      "/fluent/1f9d1-200d-1f680.svg"
    );
    expect(findFluentEmojiSvgUrl("🧑‍🚀", svgIndex)).toBe("/fluent/1f9d1-200d-1f680.svg");
  });

  it("ignores case in both stored values and file names", () => {
    expect(findFluentEmojiSvgUrl("1F602", svgIndex)).toBe("/fluent/1f602.svg");
    expect(findFluentEmojiSvgUrl("1f534", svgIndex)).toBe("/fluent/1F534.svg");
  });

  it("matches values saved with fe0f against the fe0f-free file names", () => {
    expect(findFluentEmojiSvgUrl("2764-fe0f", svgIndex)).toBe("/fluent/2764.svg");
    expect(findFluentEmojiSvgUrl("2764-fe0f-200d-1f525", svgIndex)).toBe(
      "/fluent/2764-200d-1f525.svg"
    );
    expect(findFluentEmojiSvgUrl("❤️", svgIndex)).toBe("/fluent/2764.svg");
  });

  it("returns undefined so callers show the pick-an-icon icon when no file exists", () => {
    expect(findFluentEmojiSvgUrl("1fae0", svgIndex)).toBeUndefined();
    expect(findFluentEmojiSvgUrl("1f44d-1f3fb", svgIndex)).toBeUndefined();
    expect(findFluentEmojiSvgUrl("", svgIndex)).toBeUndefined();
  });
});

describe("getFluentEmojiSvg with the generated Fluent Emoji files", () => {
  it("finds one file for the astronaut ZWJ sequence instead of person + rocket", () => {
    expect(getFluentEmojiSvg("1f9d1-200d-1f680")).toEqual({
      src: expect.stringMatching(/1f9d1-200d-1f680[^/]*\.svg/),
      alt: "🧑‍🚀",
    });
  });

  it("matches emoji-mart values that include fe0f against the fe0f-free file names", () => {
    expect(getFluentEmojiSvg("2764-fe0f")?.src).toMatch(/2764[^/]*\.svg/);
    expect(getFluentEmojiSvg("2764-fe0f-200d-1f525")?.src).toMatch(/2764-200d-1f525[^/]*\.svg/);
  });

  it("has Fluent emoji SVGs for skin tone variants", () => {
    expect(getFluentEmojiSvg("1f44d-1f3fb")?.src).toMatch(/1f44d-1f3fb[^/]*\.svg/);
  });

  it("returns undefined for emojis the Fluent set does not include, so they show the pick-an-icon icon", () => {
    expect(getFluentEmojiSvg("1f1fa-1f1f8")).toBeUndefined(); // US flag
    expect(getFluentEmojiSvg("1f46a")).toBeUndefined(); // Family
    expect(getFluentEmojiSvg("2800")).toBeUndefined(); // braille blank
  });
});

describe("PICK_AN_ICON", () => {
  it("is the white question mark and has a Fluent emoji SVG", () => {
    expect(getFluentEmojiSvg(PICK_AN_ICON)).toEqual({
      src: expect.stringMatching(/2754[^/]*\.svg/),
      alt: "❔",
    });
  });
});

describe("removeSkinTones", () => {
  it("removes every skin tone modifier and keeps the rest of the sequence", () => {
    expect(removeSkinTones("1f44d-1f3fb")).toBe("1f44d");
    expect(removeSkinTones("1f469-1f3fd-200d-1f680")).toBe("1f469-200d-1f680");
    expect(removeSkinTones("1F44D-1F3FF")).toBe("1F44D");
    expect(removeSkinTones("1f680")).toBe("1f680");
  });
});

describe("getEmojiMartIdsWithoutFluentEmojiSvg", () => {
  const hiddenIds = new Set(
    getEmojiMartIdsWithoutFluentEmojiSvg(emojiPickerData as unknown as EmojiMartData)
  );

  it("hides family emojis and flags, which have no Fluent emoji SVG", () => {
    expect(hiddenIds.has("family")).toBe(true);
    expect(hiddenIds.has("us")).toBe(true);
  });

  it("keeps emojis that have a Fluent emoji SVG", () => {
    expect(hiddenIds.has("rocket")).toBe(false);
    expect(hiddenIds.has("busts_in_silhouette")).toBe(false);
    expect(hiddenIds.has("grey_question")).toBe(false);
  });
});
