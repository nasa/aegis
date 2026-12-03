import type { FieldValidator } from "final-form";
import { secondsFromhhmmss } from "utils/formatting";

export type Stringy = string | string[] | number;

/**
 * This file contains validators to be used with form fields
 * Before using these validators in the react-final-form validate property,
 *    they must be passed through the {@link composeValidators} function
 */

// Whitespace-only text counts as empty.
const required = (value: Stringy): string | undefined => {
  if (typeof value === "string") return value.trim() ? undefined : "Required";
  return value ? undefined : "Required";
};

const mustBeNumber = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  const regex = /^-?(\d+)(\.\d+)?$/;
  return !regex.test(String(value)) ? "Not a valid number/float" : undefined;
};

const mustBeLatitude = (value: Stringy): string | undefined => {
  if (value === "" || value == null) return undefined;
  const number = Number(value);
  return !Number.isFinite(number) || number < -90 || number > 90
    ? "Latitude must be between -90 and 90"
    : undefined;
};

const mustBeLongitude = (value: Stringy): string | undefined => {
  if (value === "" || value == null) return undefined;
  const number = Number(value);
  return !Number.isFinite(number) || number < -360 || number > 360
    ? "Longitude must be between -360 and 360"
    : undefined;
};

const minValue =
  (min: number) =>
  (value: Stringy): string | undefined =>
    isNaN(Number(value)) || Number(value) >= min
      ? undefined
      : `Should be greater than or equal to ${min}`;

const maxValue =
  (max: number) =>
  (value: Stringy): string | undefined =>
    isNaN(Number(value)) || Number(value) <= max
      ? undefined
      : `Should be less than or equal to ${max}`;

const minLength =
  (min: number) =>
  (value: Stringy): string | undefined => {
    if (!value) return undefined;
    return typeof value === "string" && value.length >= min
      ? undefined
      : `Must be at least ${min} characters`;
  };

const maxLength =
  (max: number) =>
  (value: Stringy): string | undefined => {
    if (!value) return undefined;
    return typeof value === "string" && value.length <= max
      ? undefined
      : `Must be at no more than ${max} characters`;
  };

const mustBeValidJSON = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  try {
    JSON.parse(value as string);
  } catch (e) {
    return `Must be valid JSON. ${e}`;
  }
  return undefined;
};

const mustBeInteger = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  if (!isNaN(Number(value)) && Number.isInteger(Number(value))) {
    return undefined;
  } else {
    return "Must be an integer";
  }
};

const mustBeNumberGTZero = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  if (!isNaN(Number(value)) && Number(value) > 0) {
    return undefined;
  } else {
    return "Must be a number greater than 0";
  }
};

const mustBeNumberGTEZero = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  if (!isNaN(Number(value)) && Number(value) >= 0) {
    return undefined;
  } else {
    return "Must be a number greater than or equal to 0";
  }
};

const mustBeHHMMSS = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  const match = /^[+-]?(\d{2,}):(\d{2}):(\d{2})$/.exec(text);
  if (!match) return "Must be in HH:MM:SS format";
  const [, hours, minutes, seconds] = match;
  if (Number(minutes) > 59 || Number(seconds) > 59) {
    return "Minutes and seconds must be between 00 and 59";
  }
  if (!Number.isSafeInteger(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds))) {
    return "Time is too large";
  }
  return undefined;
};

/** Parse signed or unsigned HH:MM:SS, allowing hours beyond 99. Blank/invalid input returns null. */
export function parsePetSeconds(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed || mustBeHHMMSS(trimmed)) return null;
  const seconds = secondsFromhhmmss(/^[+-]/.test(trimmed) ? trimmed : `+${trimmed}`);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

const mustBeYYYYMMDD = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  if (value === "") return undefined;
  const regex = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
  if (regex.test(value as string)) {
    return undefined;
  } else {
    return "Must be in YYYY-MM-DD format";
  }
};

const mustBeUnique =
  (nameList: string[]) =>
  (value: Stringy): string | undefined => {
    if (!value || !nameList) return undefined;
    const lwrCaseValue = String(value).toLowerCase();
    if (!nameList.some((name) => name && name.toLowerCase() === lwrCaseValue)) {
      return undefined;
    } else {
      return "Name must be unique";
    }
  };

const withinBoundary =
  (minBoundary: number | undefined, maxBoundary: number | undefined) =>
  (value: Stringy): string | undefined => {
    if (!value || !minBoundary || !maxBoundary) return undefined;
    if (minBoundary && maxBoundary) {
      return minBoundary <= Number(value) && Number(value) <= maxBoundary
        ? undefined
        : "Needs to be within boundary";
    }
  };

const mustBeISOString = (value: Stringy): string | undefined => {
  if (!value) return undefined;
  if (typeof value !== "string") return "Must be a string";
  // check using regex for ISO 8601 format
  const isoRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
  if (isoRegex.test(value)) {
    return undefined;
  }
  return "Must be a valid ISO 8601 date string (YYYY-MM-DDTHH:mm:ssZ)";
};

export const validators = {
  required,
  mustBeNumber,
  mustBeLatitude,
  mustBeLongitude,
  minValue,
  maxValue,
  minLength,
  maxLength,
  mustBeValidJSON,
  mustBeInteger,
  mustBeNumberGTZero,
  mustBeNumberGTEZero,
  mustBeHHMMSS,
  mustBeYYYYMMDD,
  withinBoundary,
  mustBeUnique,
  mustBeISOString,
};

/** UseFieldConfig<any>.validate?: FieldValidator<any> */
export const composeValidators = (...validators: FieldValidator<unknown>[]) => {
  return (
    // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types, @typescript-eslint/no-explicit-any
    value: any,
    allValues: Record<string, unknown>
  ): string | undefined => {
    return validators.reduce((error, validator) => error || validator(value, allValues), undefined);
  };
};

/**
 * Filter functions to prevent invalid characters from appearing in input fields
 * These should be used in the onChange handler of input components
 * They work with the validators above
 */

export const filterNumbersOnly = (value: Stringy): string => {
  return String(value).replace(/[^0-9.-]/g, "");
};

export const filterIntegersOnly = (value: Stringy): string => {
  return String(value).replace(/[^0-9-]/g, "");
};

export const filterHHMMSS = (value: Stringy): string => {
  return String(value).replace(/[^0-9:+-]/g, "");
};

export const filterISOString = (value: Stringy): string => {
  return String(value).replace(/[^0-9T:Z.-]/g, "");
};

const filterNumbersValidators = ["mustBeNumber", "mustBeNumberGTZero", "mustBeNumberGTEZero"];

const validatorsWithFilters: Record<string, (value: Stringy) => string> = {
  ...Object.fromEntries(filterNumbersValidators.map((validator) => [validator, filterNumbersOnly])),

  mustBeInteger: filterIntegersOnly,
  mustBeLatitude: filterNumbersOnly,
  mustBeLongitude: filterNumbersOnly,
  mustBeYYYYMMDD: filterIntegersOnly,
  mustBeHHMMSS: filterHHMMSS,
  mustBeISOString: filterISOString,
};

export const composeFilters = (...filterFunctions: Array<(value: Stringy) => string>) => {
  return (value: Stringy): string => {
    return filterFunctions.reduce((filtered, filter) => filter(filtered), String(value));
  };
};

export const getFiltersForValidators = (
  validatorFunctions: Array<
    (value: Stringy, allValues?: Record<string, unknown>) => string | undefined
  >
): ((value: Stringy) => string) => {
  if (!validatorFunctions) {
    return (value: Stringy) => String(value);
  }

  const filters = validatorFunctions
    .map((validatorFn) => validatorsWithFilters[validatorFn.name])
    .filter((filterFn) => filterFn !== undefined);

  if (filters.length === 0) {
    return (value: Stringy) => String(value);
  }

  if (filters.length === 1) {
    return filters[0];
  }

  return composeFilters(...filters);
};
