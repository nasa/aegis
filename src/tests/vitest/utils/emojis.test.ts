import {
  buildFluentEmojiSvgIndex,
  emojiToUnified,
  findFluentEmojiSvgUrl,
  getCustomEmoji,
  getFluentEmojiSvg,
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
  const svgIndex = buildFluentEmojiSvgIndex({
    "../assets/emoji/1f602.svg": "/assets/1f602-hash.svg",
    "../assets/emoji/2764-fe0f.svg": "/assets/2764-fe0f-hash.svg",
    "../assets/emoji/1f9d1-200d-1f680.svg": "/assets/astronaut-hash.svg",
    "../assets/emoji/1F534.svg": "/assets/1f534-hash.svg",
    "../assets/emoji/263a-fe0f.svg": "/assets/263a-fe0f-hash.svg",
    "../assets/emoji/263a.svg": "/assets/263a-hash.svg",
  });

  it("matches exact unified values", () => {
    expect(findFluentEmojiSvgUrl("1f602", svgIndex)).toBe("/assets/1f602-hash.svg");
    expect(findFluentEmojiSvgUrl("2764-fe0f", svgIndex)).toBe("/assets/2764-fe0f-hash.svg");
  });

  it("finds one file for a ZWJ sequence instead of its parts", () => {
    expect(findFluentEmojiSvgUrl("1f9d1-200d-1f680", svgIndex)).toBe("/assets/astronaut-hash.svg");
    expect(findFluentEmojiSvgUrl("🧑‍🚀", svgIndex)).toBe("/assets/astronaut-hash.svg");
  });

  it("ignores case in both stored values and file names", () => {
    expect(findFluentEmojiSvgUrl("1F602", svgIndex)).toBe("/assets/1f602-hash.svg");
    expect(findFluentEmojiSvgUrl("1f534", svgIndex)).toBe("/assets/1f534-hash.svg");
  });

  it("matches values saved with or without fe0f", () => {
    expect(findFluentEmojiSvgUrl("2764", svgIndex)).toBe("/assets/2764-fe0f-hash.svg");
    expect(findFluentEmojiSvgUrl("1f602-fe0f", svgIndex)).toBe("/assets/1f602-hash.svg");
  });

  it("prefers an exact file name over a fe0f-free alias", () => {
    expect(findFluentEmojiSvgUrl("263a", svgIndex)).toBe("/assets/263a-hash.svg");
    expect(findFluentEmojiSvgUrl("263a-fe0f", svgIndex)).toBe("/assets/263a-fe0f-hash.svg");
  });

  it("returns undefined so callers fall back to the system font when no file exists", () => {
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

  it("returns undefined for emojis the Fluent set does not include, so they use the system font", () => {
    expect(getFluentEmojiSvg("1f1fa-1f1f8")).toBeUndefined(); // US flag
    expect(getFluentEmojiSvg("1f46a")).toBeUndefined(); // Family
    expect(getFluentEmojiSvg("2800")).toBeUndefined(); // braille blank, used as "no icon"
  });
});
