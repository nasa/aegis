import type { FunctionComponent } from "react";
import { useEffect, useRef, useState } from "react";
import { Picker } from "emoji-mart";
import emojiPickerData from "@emoji-mart/data";
import { getCustomEmoji, getFluentEmojiSvg, isUnifiedHex } from "utils/emojis";
import { decodeEmoji } from "utils/formatting";
import globalElementStyles from "./_global-elements.module.css";

/**
 * Component to render both standard Unicode emojis and custom emoji images
 *
 * Unicode emojis with a Fluent emoji SVG render as that SVG (1em), centered in the space the system
 * font glyph takes; the rest, and any SVG that fails to load, render as text with the system emoji
 * font.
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
  const fluentEmojiSvg = getFluentEmojiSvg(iconValue);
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
  const emoji = isUnifiedHex(iconValue) ? decodeEmoji(iconValue) : iconValue;
  if (!emoji) return null;

  return textClassName ? <span className={textClassName}>{emoji}</span> : <>{emoji}</>;
};

/**
 * Custom emoji picker component with configurable custom emojis
 */
export const EmojiPicker: FunctionComponent<{
  onEmojiSelect: (emoji: EmojiSelectEvent) => void;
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
    onEmojiSelect,
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<Picker | null>(null);
  const initialOptions = useRef(options);

  useEffect(() => {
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
