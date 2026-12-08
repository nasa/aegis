import type { FunctionComponent } from "react";
import { useEffect, useRef, useState } from "react";
import { Picker } from "emoji-mart";
import emojiPickerData from "@emoji-mart/data";
import type { EmojiMartData } from "@emoji-mart/data";
import {
  getCustomEmoji,
  getEmojiMartIdsWithoutFluentEmojiSvg,
  getFluentEmojiSvg,
  isUnifiedHex,
  PICK_AN_ICON,
  removeSkinTones,
  warnUnsupportedIcon,
} from "utils/emojis";
import { decodeEmoji } from "utils/formatting";
import globalElementStyles from "./_global-elements.module.css";

/**
 * Component to render both standard Unicode emojis and custom emoji images
 *
 * Unicode emojis with a Fluent emoji SVG render as that SVG (1em), centered in the space the system
 * font glyph takes. Any other value renders as `PICK_AN_ICON`. An SVG that fails to load renders as
 * text with the system emoji font.
 *
 * Image-backed (custom) icons are sized by `customSizeEm` unless `imageClassName` is
 * supplied, in which case the class takes over all sizing/spacing.
 */
export const EmojiRenderer: FunctionComponent<{
  iconValue: string;
  customSizeEm?: number;
  /** Class applied to image-backed icons; replaces the inline em sizing. */
  imageClassName?: string;
  /** Optional wrapper class for a Unicode emoji, as text or as its Fluent emoji SVG. */
  textClassName?: string;
}> = ({ iconValue, customSizeEm = 1.1, imageClassName, textClassName }) => {
  const [failedSvgSrc, setFailedSvgSrc] = useState<string>();
  if (!iconValue) return null;

  const imageStyle = imageClassName
    ? undefined
    : { width: `${customSizeEm}em`, height: `${customSizeEm}em` };

  const customEmoji = getCustomEmoji(iconValue);
  if (customEmoji) {
    return (
      <img
        src={customEmoji.src}
        alt={customEmoji.alt}
        className={imageClassName}
        style={imageStyle}
      />
    );
  }

  // A Fluent emoji SVG stands in for the system font glyph, so it takes the glyph's size and
  // `textClassName` rather than the image icon sizing.
  let shownIconValue = iconValue;
  let fluentEmojiSvg = getFluentEmojiSvg(iconValue);
  if (!fluentEmojiSvg) {
    warnUnsupportedIcon(iconValue);
    shownIconValue = PICK_AN_ICON;
    fluentEmojiSvg = getFluentEmojiSvg(PICK_AN_ICON);
  }
  if (fluentEmojiSvg && fluentEmojiSvg.src !== failedSvgSrc) {
    // The glyph box reserves the glyph's width and baseline, so the SVG sits where the glyph did.
    const fluentEmojiImage = (
      <span className={globalElementStyles.fluentEmojiGlyphBox} data-glyph={fluentEmojiSvg.alt}>
        <img
          src={fluentEmojiSvg.src}
          alt={fluentEmojiSvg.alt}
          style={{
            position: "absolute",
            inset: 0,
            margin: "auto",
            width: "1em",
            height: "1em",
          }}
          draggable={false}
          onError={() => setFailedSvgSrc(fluentEmojiSvg.src)}
        />
      </span>
    );
    return textClassName ? (
      <span className={textClassName}>{fluentEmojiImage}</span>
    ) : (
      fluentEmojiImage
    );
  }

  // Handle standard Unicode emojis; a literal emoji character passes through like on the map.
  const emoji = isUnifiedHex(shownIconValue) ? decodeEmoji(shownIconValue) : shownIconValue;
  if (!emoji) return null;

  return textClassName ? <span className={textClassName}>{emoji}</span> : <>{emoji}</>;
};

/** Emojis hidden from the picker because they have no Fluent emoji SVG. */
const emojiIdsWithoutFluentEmojiSvg = getEmojiMartIdsWithoutFluentEmojiSvg(
  emojiPickerData as unknown as EmojiMartData
);
/** Where emoji-mart keeps the chosen skin tone, which would otherwise override `skin`. */
const EMOJI_MART_SKIN_STORAGE_KEY = "emoji-mart.skin";

/**
 * Custom emoji picker component with configurable custom emojis. Offers only emojis with a Fluent
 * emoji SVG, without skin tones.
 */
export const EmojiPicker: FunctionComponent<{
  onEmojiSelect: (emoji: EmojiSelectEvent, event?: Event) => void;
  emojiButtonSize?: number;
  emojiSize?: number;
  perLine?: number;
  darkMode?: boolean;
  customEmojis?: CustomEmojiCategory[];
}> = ({
  onEmojiSelect,
  emojiButtonSize = 30,
  emojiSize = 20,
  perLine = 10,
  darkMode = true,
  customEmojis,
}) => {
  // Default custom emoji configuration for station icon
  const defaultCustomEmojis: CustomEmojiCategory[] = [
    {
      id: "artemis",
      name: "Artemis",
      emojis: [
        {
          id: "station",
          name: "Station",
          keywords: ["station", "location", "marker", "artemis"],
          skins: [{ src: "/images/station.svg" }],
        },
        {
          id: "astronaut",
          name: "Astronaut",
          keywords: ["astro", "astronaut"],
          skins: [{ src: "/images/astronaut_outline.svg" }],
        },
      ],
    },
    // Add more custom emoji categories here as needed
  ];

  const emojiCategories = customEmojis || defaultCustomEmojis;

  const options = {
    data: emojiPickerData,
    custom: emojiCategories,
    emojiButtonSize,
    emojiSize,
    perLine,
    darkMode,
    exceptEmojis: emojiIdsWithoutFluentEmojiSvg,
    skin: 1,
    skinTonePosition: "none",
    onEmojiSelect: (emoji: EmojiSelectEvent, event?: Event) =>
      onEmojiSelect(
        emoji.unified ? { ...emoji, unified: removeSkinTones(emoji.unified) } : emoji,
        event
      ),
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<Picker | null>(null);
  const initialOptions = useRef(options);

  useEffect(() => {
    window.localStorage.removeItem(EMOJI_MART_SKIN_STORAGE_KEY);
    const picker = new Picker(initialOptions.current);
    pickerRef.current = picker;
    containerRef.current?.appendChild(picker);
    return () => {
      picker.remove();
      pickerRef.current = null;
    };
  }, []);

  useEffect(() => {
    pickerRef.current?.update(options);
  });

  return <div ref={containerRef} />;
};
