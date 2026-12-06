/**
 * SearchField: a field that filters what a dialog lists (Settings, New Project's templates). A
 * magnifier at its start; at its end an X that empties it, whose room is always held, so the text
 * never moves when it comes. Escape in it empties a query (the next Escape closes the dialog);
 * the X does the same for the pointer and gives the focus back to the field.
 * `inputRef` reaches its input (Ctrl+F puts the focus there). `onKeyDown` hears the field's other
 * keys (New Project: Down goes to the first card); `onEnter` is Enter's. `label` names it for
 * assistive technology (the placeholder and the magnifier say what it is). `className` and
 * `data-*` are for placement and tests only.
 */
import { type KeyboardEvent, type RefObject, useId, useLayoutEffect, useRef } from "react";
import { t } from "../../../shared/strings/index.js";
import { CloseIcon, SearchIcon } from "../icons.js";
import { IconButton } from "./IconButton.js";
import { TextField } from "./TextField.js";
import type { Text } from "./text.js";
import { VisuallyHidden } from "./VisuallyHidden.js";

export interface SearchFieldProps {
  label: Text<"aria">;
  placeholder: Text<"placeholder">;
  query: string;
  onQuery: (query: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onEnter?: () => void;
  className?: string;
  [data: `data-${string}`]: string | boolean | undefined;
}

export function SearchField({
  label,
  placeholder,
  query,
  onQuery,
  inputRef,
  onKeyDown,
  onEnter,
  className,
  ...data
}: SearchFieldProps) {
  const labelId = useId();
  const box = useRef<HTMLDivElement>(null);
  // the kit field owns its input: reach it once mounted
  useLayoutEffect(() => {
    if (!inputRef) return;
    inputRef.current = box.current?.querySelector("input") ?? null;
    return () => {
      inputRef.current = null;
    };
  }, [inputRef]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the keys of the field it holds
    <div
      ref={box}
      className={className ? `k-searchfield ${className}` : "k-searchfield"}
      {...data}
      onKeyDown={(e) => {
        if (e.defaultPrevented) return;
        if (e.key === "Escape" && query !== "") {
          e.preventDefault();
          e.stopPropagation();
          onQuery("");
          return;
        }
        onKeyDown?.(e);
      }}
    >
      <VisuallyHidden id={labelId}>{label}</VisuallyHidden>
      <TextField
        label={label}
        labelledBy={labelId}
        value={query}
        onChange={onQuery}
        placeholder={placeholder}
        search
        maxLength={200}
        start={<SearchIcon size="sm" />}
        {...(onEnter ? { onEnter } : {})}
        end={
          <span className="k-searchfield-clear">
            {query !== "" && (
              <IconButton
                size="sm"
                icon={<CloseIcon size="sm" />}
                label={t("kit.search.clear")}
                tooltip={false}
                data-search-clear
                onClick={(e) => {
                  onQuery("");
                  e.currentTarget
                    .closest(".k-searchfield")
                    ?.querySelector<HTMLInputElement>("input")
                    ?.focus();
                }}
              />
            )}
          </span>
        }
      />
    </div>
  );
}
