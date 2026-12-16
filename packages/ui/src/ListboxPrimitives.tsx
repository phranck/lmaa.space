import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  HTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  Ref,
  RefObject,
} from "react";
import { createPortal } from "react-dom";

import { cx } from "./classNames";
import { OverlayLayerZIndexContext, resolveOverlayZIndex } from "./overlay-stack";

type ControlTriggerSize = "field" | "large";

export interface ControlTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  activeDescendant?: string;
  controls?: string;
  controlSize?: ControlTriggerSize;
  contentClassName?: string;
  fullWidth?: boolean;
  invalid?: boolean;
  leadingIcon?: ReactNode;
  multiline?: boolean;
  open?: boolean;
  placeholder?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
  trailingIcon?: ReactNode;
}

export function ControlTrigger({
  activeDescendant,
  children,
  className,
  contentClassName,
  controlSize = "field",
  controls,
  disabled,
  fullWidth = true,
  invalid = false,
  leadingIcon,
  multiline = false,
  open,
  placeholder,
  ref,
  trailingIcon,
  type = "button",
  ...buttonProps
}: ControlTriggerProps) {
  const {
    "aria-controls": ariaControls,
    "aria-expanded": ariaExpanded,
    "aria-haspopup": ariaHasPopup,
    "aria-invalid": ariaInvalid,
    ...restButtonProps
  } = buttonProps;
  const hasContent = children !== undefined && children !== null;

  return (
    <button
      aria-activedescendant={activeDescendant}
      aria-controls={ariaControls ?? controls}
      aria-expanded={ariaExpanded ?? open}
      aria-haspopup={ariaHasPopup ?? "listbox"}
      aria-invalid={ariaInvalid ?? (invalid || undefined)}
      className={cx(
        "inline-flex items-center gap-2 rounded-control border bg-[var(--ds-form-control-bg,var(--ds-input-bg))] text-sm text-[var(--ds-text)] transition-colors",
        fullWidth && "w-full",
        "focus:border-[var(--ds-border-focus)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-focus-ring)]",
        "disabled:cursor-not-allowed disabled:opacity-[var(--ds-control-disabled-opacity)]",
        controlSize === "large"
          ? multiline
            ? "min-h-[var(--ds-control-h-field-large)] px-4 py-2"
            : "h-[var(--ds-control-h-field-large)] px-4"
          : multiline
            ? "min-h-[var(--ds-control-h-field)] px-3 py-1.5"
            : "h-[var(--ds-control-h-field)] px-3",
        invalid ? "border-[var(--ds-danger-border,var(--ds-danger))]" : "border-[var(--ds-border)]",
        open && "border-[var(--ds-border-focus)] ring-2 ring-[var(--ds-focus-ring)]",
        className,
      )}
      disabled={disabled}
      ref={ref}
      role="combobox"
      type={type}
      {...restButtonProps}
    >
      {leadingIcon && (
        <span className="flex shrink-0 items-center text-[var(--ds-text-muted)]">
          {leadingIcon}
        </span>
      )}
      <span
        className={cx(
          "min-w-0 flex-1 truncate text-left",
          !hasContent && "text-[var(--ds-text-muted)]",
          contentClassName,
        )}
      >
        {hasContent ? children : placeholder}
      </span>
      {trailingIcon && (
        <span className="flex shrink-0 items-center text-[var(--ds-text-muted)]">
          {trailingIcon}
        </span>
      )}
    </button>
  );
}

interface ListboxContextValue {
  activeValue?: string;
  disabledValues: ReadonlySet<string>;
  getOptionId: (value: string) => string | undefined;
  listboxId: string;
  selectedValue?: string;
  selectValue: (value: string) => void;
  setActiveValue: (value: string) => void;
}

const ListboxContext = createContext<ListboxContextValue | null>(null);
const EMPTY_DISABLED_VALUES: readonly string[] = [];

interface ListboxPopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight?: string;
  width: number;
}

export interface ListboxPopoverRenderState {
  activeDescendantId?: string;
  activeValue?: string;
  listboxId: string;
}

export interface ListboxPopoverProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "onSelect"
> {
  activeValue?: string;
  children: ReactNode | ((state: ListboxPopoverRenderState) => ReactNode);
  closeOnSelect?: boolean;
  defaultActiveValue?: string;
  disabledValues?: readonly string[];
  /** Place a portalled menu on the roomier side and cap its scroll area. */
  fitViewport?: boolean;
  labelledBy?: string;
  listboxId?: string;
  matchTriggerWidth?: boolean;
  onActiveValueChange?: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onSelect?: (value: string) => void;
  open: boolean;
  optionValues: readonly string[];
  placementOffset?: number;
  portal?: boolean;
  portalContainer?: HTMLElement;
  /** Fixed search field above the options. Pass null or false while waiting
   * for the first character to reserve Space for text input. */
  searchField?: ReactNode;
  selectedValue?: string;
  triggerRef: RefObject<HTMLElement | null>;
}

export function ListboxPopover({
  activeValue,
  children,
  className,
  closeOnSelect = true,
  defaultActiveValue,
  disabledValues = EMPTY_DISABLED_VALUES,
  fitViewport = false,
  labelledBy,
  listboxId,
  matchTriggerWidth = true,
  onActiveValueChange,
  onOpenChange,
  onSelect,
  open,
  optionValues,
  placementOffset = 6,
  portal = true,
  portalContainer,
  searchField,
  selectedValue,
  style,
  triggerRef,
  ...popoverProps
}: ListboxPopoverProps) {
  const generatedId = useId();
  const resolvedListboxId = listboxId ?? `${generatedId}-listbox`;
  const popoverRef = useRef<HTMLDivElement>(null);
  const overlayLayerZIndex = use(OverlayLayerZIndexContext);
  const portalPosition = useListboxPortalPosition({
    fitViewport,
    open,
    placementOffset,
    portal,
    triggerRef,
  });
  const disabledValueSet = useMemo(() => new Set(disabledValues), [disabledValues]);
  const enabledOptionValues = useMemo(
    () => optionValues.filter((value) => !disabledValueSet.has(value)),
    [disabledValueSet, optionValues],
  );
  const firstEnabledValue = enabledOptionValues[0];
  const [internalActiveValue, replaceInternalActiveValue] = useReducer(
    (_current: string | undefined, next: string | undefined) => next,
    defaultActiveValue ?? selectedValue ?? firstEnabledValue,
  );
  const requestedActiveValue = activeValue ?? internalActiveValue;
  const currentActiveValue =
    requestedActiveValue && enabledOptionValues.includes(requestedActiveValue)
      ? requestedActiveValue
      : selectedValue && enabledOptionValues.includes(selectedValue)
        ? selectedValue
        : firstEnabledValue;

  const activateValue = useCallback(
    (nextValue: string) => {
      if (disabledValueSet.has(nextValue)) {
        return;
      }
      if (activeValue === undefined) {
        replaceInternalActiveValue(nextValue);
      }
      onActiveValueChange?.(nextValue);
    },
    [activeValue, disabledValueSet, onActiveValueChange],
  );

  const getOptionId = useCallback(
    (value: string) => {
      const optionIndex = optionValues.indexOf(value);
      return optionIndex >= 0 ? `${resolvedListboxId}-option-${optionIndex}` : undefined;
    },
    [optionValues, resolvedListboxId],
  );

  const selectValue = useCallback(
    (value: string) => {
      if (disabledValueSet.has(value)) {
        return;
      }
      onSelect?.(value);
      if (closeOnSelect) {
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    },
    [closeOnSelect, disabledValueSet, onOpenChange, onSelect, triggerRef],
  );

  useListboxDismissal({
    onOpenChange,
    open,
    popoverRef,
    triggerRef,
  });

  useListboxKeyboardNavigation({
    searchContainer: searchField !== undefined ? popoverRef : undefined,
    currentActiveValue,
    enabledOptionValues,
    firstEnabledValue,
    onOpenChange,
    open,
    selectValue,
    setActiveValue: activateValue,
    triggerRef,
  });

  const activeDescendantId = currentActiveValue ? getOptionId(currentActiveValue) : undefined;
  const hasSearchField = Boolean(searchField);
  useLayoutEffect(() => {
    if (!fitViewport || !portal || !open || !activeDescendantId) return;
    const menu = hasSearchField ? document.getElementById(resolvedListboxId) : popoverRef.current;
    const option = document.getElementById(activeDescendantId);
    if (!menu || !option || !menu.contains(option)) return;
    // Keep keyboard navigation inside the menu without scrolling the page.
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = bottom - menu.clientHeight;
  }, [
    activeDescendantId,
    resolvedListboxId,
    currentActiveValue,
    hasSearchField,
    fitViewport,
    open,
    portal,
    portalPosition?.maxHeight,
    portalPosition?.width,
  ]);

  if (!open) {
    return null;
  }
  const contextValue: ListboxContextValue = {
    activeValue: currentActiveValue,
    disabledValues: disabledValueSet,
    getOptionId,
    listboxId: resolvedListboxId,
    selectedValue,
    selectValue,
    setActiveValue: activateValue,
  };
  const renderState: ListboxPopoverRenderState = {
    activeDescendantId,
    activeValue: currentActiveValue,
    listboxId: resolvedListboxId,
  };
  const portalStyle: CSSProperties | undefined =
    portal && portalPosition
      ? {
          left: portalPosition.left,
          minWidth: matchTriggerWidth ? portalPosition.width : undefined,
          position: "fixed",
          top: portalPosition.top,
          bottom: portalPosition.bottom,
          maxHeight: portalPosition.maxHeight,
          width: matchTriggerWidth ? portalPosition.width : undefined,
          zIndex:
            overlayLayerZIndex === undefined
              ? undefined
              : resolveOverlayZIndex(overlayLayerZIndex, 50),
          ...style,
        }
      : style;
  const content = typeof children === "function" ? children(renderState) : children;
  const popover = (
    <ListboxPopoverContent
      activeDescendantId={activeDescendantId}
      className={className}
      contextValue={contextValue}
      labelledBy={labelledBy}
      portal={portal}
      popoverRef={popoverRef}
      resolvedListboxId={resolvedListboxId}
      searchField={searchField}
      style={portalStyle}
      {...popoverProps}
    >
      {content}
    </ListboxPopoverContent>
  );

  const portalTarget =
    portalContainer ?? (typeof document !== "undefined" ? document.body : undefined);

  return portal && portalTarget ? createPortal(popover, portalTarget) : popover;
}

interface ListboxPortalPositionParams {
  fitViewport: boolean;
  open: boolean;
  placementOffset: number;
  portal: boolean;
  triggerRef: RefObject<HTMLElement | null>;
}

function useListboxPortalPosition({
  fitViewport,
  open,
  placementOffset,
  portal,
  triggerRef,
}: ListboxPortalPositionParams) {
  const [portalPosition, setPortalPosition] = useState<ListboxPopoverPosition | null>(null);

  useLayoutEffect(() => {
    if (!open || !portal) {
      return;
    }

    const viewport = fitViewport ? window.visualViewport : null;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) {
        return;
      }

      const rect = trigger.getBoundingClientRect();
      const start = viewport?.offsetTop ?? 0;
      const end = start + (viewport?.height ?? window.innerHeight);
      const above = Math.min(rect.top, end) - start;
      const below = end - Math.max(rect.bottom, start);
      const openAbove = fitViewport && above > below;
      // Leave the same gap at the viewport edge as at the trigger.
      const available = Math.max(0, Math.max(above, below) - 2 * placementOffset);
      setPortalPosition({
        left: rect.left,
        top: openAbove
          ? undefined
          : (fitViewport ? Math.max(start, rect.bottom) : rect.bottom) + placementOffset,
        bottom: openAbove
          ? window.innerHeight - Math.min(rect.top, end) + placementOffset
          : undefined,
        maxHeight: fitViewport ? `min(16rem, ${available}px)` : undefined,
        width: rect.width,
      });
    };

    updatePosition();
    viewport?.addEventListener("resize", updatePosition);
    viewport?.addEventListener("scroll", updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      viewport?.removeEventListener("resize", updatePosition);
      viewport?.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [fitViewport, open, placementOffset, portal, triggerRef]);

  return portalPosition;
}

interface ListboxDismissalParams {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  popoverRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLElement | null>;
}

function useListboxDismissal({
  onOpenChange,
  open,
  popoverRef,
  triggerRef,
}: ListboxDismissalParams) {
  const handleDocumentMouseDown = useEffectEvent((event: globalThis.MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    if (triggerRef.current?.contains(target)) {
      return;
    }
    if (popoverRef.current?.contains(target)) {
      return;
    }
    onOpenChange(false);
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    document.addEventListener("mousedown", handleDocumentMouseDown);
    return () => document.removeEventListener("mousedown", handleDocumentMouseDown);
  }, [open]);
}

interface ListboxKeyboardNavigationParams {
  searchContainer?: RefObject<HTMLElement | null>;
  currentActiveValue?: string;
  enabledOptionValues: readonly string[];
  firstEnabledValue?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  selectValue: (value: string) => void;
  setActiveValue: (value: string) => void;
  triggerRef: RefObject<HTMLElement | null>;
}

function useListboxKeyboardNavigation({
  searchContainer,
  currentActiveValue,
  enabledOptionValues,
  firstEnabledValue,
  onOpenChange,
  open,
  selectValue,
  setActiveValue,
  triggerRef,
}: ListboxKeyboardNavigationParams) {
  const handleDocumentKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      triggerRef.current?.focus();
      return;
    }

    if (searchContainer && event.key === " ") return;
    if (isTextEntryTarget(event.target)) {
      if (!searchContainer?.current?.contains(event.target) || event.isComposing) return;
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
      if (event.key === "Enter" && !currentActiveValue) event.preventDefault();
    }

    const moveActiveValue = (direction: 1 | -1) => {
      if (enabledOptionValues.length === 0) {
        return;
      }

      const currentIndex = currentActiveValue
        ? enabledOptionValues.indexOf(currentActiveValue)
        : -1;
      const nextIndex =
        currentIndex >= 0
          ? (currentIndex + direction + enabledOptionValues.length) % enabledOptionValues.length
          : direction > 0
            ? 0
            : enabledOptionValues.length - 1;

      setActiveValue(enabledOptionValues[nextIndex]);
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation();
        moveActiveValue(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation();
        moveActiveValue(-1);
        break;
      case "Home":
        event.preventDefault();
        event.stopPropagation();
        if (firstEnabledValue) {
          setActiveValue(firstEnabledValue);
        }
        break;
      case "End": {
        event.preventDefault();
        event.stopPropagation();
        const lastEnabledValue = enabledOptionValues[enabledOptionValues.length - 1];
        if (lastEnabledValue) {
          setActiveValue(lastEnabledValue);
        }
        break;
      }
      case "Enter":
      case " ":
        if (!currentActiveValue) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        selectValue(currentActiveValue);
        break;
      default:
        break;
    }
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    document.addEventListener("keydown", handleDocumentKeyDown, true);
    return () => document.removeEventListener("keydown", handleDocumentKeyDown, true);
  }, [open]);
}

interface ListboxPopoverContentProps extends HTMLAttributes<HTMLDivElement> {
  searchField?: ReactNode;
  activeDescendantId?: string;
  contextValue: ListboxContextValue;
  labelledBy?: string;
  portal: boolean;
  popoverRef: RefObject<HTMLDivElement | null>;
  resolvedListboxId: string;
}

function ListboxPopoverContent({
  searchField,
  activeDescendantId,
  children,
  className,
  contextValue,
  labelledBy,
  portal,
  popoverRef,
  resolvedListboxId,
  style,
  ...popoverProps
}: ListboxPopoverContentProps) {
  const listboxProps = {
    "aria-activedescendant": activeDescendantId,
    "aria-labelledby": labelledBy,
    id: resolvedListboxId,
    role: "listbox",
    tabIndex: -1,
  };
  return (
    <ListboxContext.Provider value={contextValue}>
      <div
        {...(!searchField && listboxProps)}
        className={cx(
          "max-h-64 overflow-y-auto rounded-control border border-[var(--ds-border)] bg-[var(--ds-surface)] py-1 shadow-[var(--ds-overlay-shadow)]",
          "z-[var(--ds-overlay-z-dropdown)]",
          !portal && "absolute mt-1 min-w-full",
          Boolean(searchField) && "flex flex-col !overflow-hidden",
          className,
        )}
        ref={popoverRef}
        style={style}
        {...popoverProps}
      >
        {searchField}
        {searchField ? (
          <div {...listboxProps} className="relative min-h-0 overflow-y-auto">
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    </ListboxContext.Provider>
  );
}

export interface ListboxOptionProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onSelect" | "value"
> {
  active?: boolean;
  addOn?: ReactNode;
  leadingIcon?: ReactNode;
  onSelect?: (value: string) => void;
  selected?: boolean;
  value: string;
}

export function ListboxOption({
  active,
  addOn,
  children,
  className,
  disabled,
  leadingIcon,
  onClick,
  onKeyDown,
  onMouseEnter,
  onSelect,
  selected,
  type = "button",
  value,
  ...buttonProps
}: ListboxOptionProps) {
  const context = use(ListboxContext);
  const disabledState = disabled ?? context?.disabledValues.has(value) ?? false;
  const selectedState = selected ?? context?.selectedValue === value;
  const activeState = active ?? context?.activeValue === value;
  const optionId = context?.getOptionId(value);

  const selectOption = useCallback(() => {
    onSelect?.(value);
    context?.selectValue(value);
  }, [context, onSelect, value]);

  const selectOptionFromClick = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || disabledState) {
      return;
    }
    selectOption();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabledState) {
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    event.preventDefault();
    selectOption();
  };

  const handleMouseEnter = (event: MouseEvent<HTMLButtonElement>) => {
    onMouseEnter?.(event);
    if (event.defaultPrevented || disabledState) {
      return;
    }
    context?.setActiveValue(value);
  };

  return (
    <button
      aria-selected={selectedState}
      className={cx(
        "flex min-h-[var(--ds-control-h-menu-item)] w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors",
        "hover:bg-[var(--ds-control-hover-bg)] hover:text-[var(--ds-text)]",
        "disabled:pointer-events-none disabled:opacity-[var(--ds-control-disabled-opacity)]",
        activeState && "bg-[var(--ds-control-hover-bg)] text-[var(--ds-text)]",
        selectedState && "font-medium text-[var(--ds-text)]",
        !selectedState && "text-[var(--ds-text-secondary)]",
        className,
      )}
      disabled={disabledState}
      id={optionId}
      onClick={selectOptionFromClick}
      onKeyDown={handleKeyDown}
      onMouseEnter={handleMouseEnter}
      role="option"
      type={type}
      {...buttonProps}
    >
      {leadingIcon && (
        <span className="flex shrink-0 items-center text-[var(--ds-text-muted)]">
          {leadingIcon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {addOn && (
        <span className="flex shrink-0 items-center text-[var(--ds-text-muted)]">{addOn}</span>
      )}
    </button>
  );
}

function isTextEntryTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}
