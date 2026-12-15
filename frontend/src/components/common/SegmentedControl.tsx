import { useRef, type KeyboardEvent } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  /** Accessible name of the group (aria-label). */
  label: string;
  options: SegmentedOption<T>[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  /** Stretch the options to fill the row. */
  block?: boolean;
}

/**
 * A single choice among a few views (radio semantics): role="radiogroup" with role="radio" options,
 * one tab stop (roving tabindex), arrow keys move + select (RTL-aware: in RTL, ArrowLeft goes forward),
 * Home/End jump to the ends. Every option is at least 44×44px.
 */
export function SegmentedControl<T extends string>({ label, options, value, onChange, className = "", block = false }: SegmentedControlProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const tabIndexOwner = selectedIndex >= 0 ? selectedIndex : 0;

  const moveTo = (index: number) => {
    const count = options.length;
    if (count === 0) return;
    const next = ((index % count) + count) % count;
    refs.current[next]?.focus();
    const option = options[next];
    if (option && option.value !== value) onChange(option.value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    switch (event.key) {
      case "ArrowRight":
        moveTo(rtl ? index - 1 : index + 1);
        break;
      case "ArrowLeft":
        moveTo(rtl ? index + 1 : index - 1);
        break;
      case "ArrowDown":
        moveTo(index + 1);
        break;
      case "ArrowUp":
        moveTo(index - 1);
        break;
      case "Home":
        moveTo(0);
        break;
      case "End":
        moveTo(options.length - 1);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div role="radiogroup" aria-label={label} className={["segmented", block ? "segmented-block" : "", className].filter(Boolean).join(" ")}>
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={index === tabIndexOwner ? 0 : -1}
            className="segmented-option"
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
