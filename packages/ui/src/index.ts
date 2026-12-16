/** Shared overlay stack for nested dialog/alert management. */
export {
  getOverlayStackSnapshot,
  OverlayLayerZIndexContext,
  registerOverlay,
  resolveOverlayZIndex,
  subscribeOverlayStack,
} from "./overlay-stack.ts";
export type { OverlayLayerZIndex } from "./overlay-stack.ts";
/** Shared overlay card (fixed-size modal base). */
export { OverlayCard } from "./OverlayCard.tsx";
/** Shared dialog component with header, body, footer. */
export { Dialog, dialogHeaderIconClass } from "./Dialog.tsx";
/** Shared alert dialog with variant icons (info, warning, error). */
export { AlertDialog } from "./AlertDialog.tsx";
/** Shared character counter component. */
export { CharCounter } from "./CharCounter.tsx";
/** Re-exported props for `CharCounter`. */
export type { CharCounterProps } from "./CharCounter.tsx";
/** Shared duotone button icon catalog for dashboard picker and website rendering. */
export {
  BUTTON_ICON_COMPONENTS,
  BUTTON_ICON_LIST,
  getButtonIconComponent,
} from "./ButtonIcons.tsx";
/** Re-exported button icon types. */
export type { ButtonIconComponent, ButtonIconEntry, ButtonIconName } from "./ButtonIcons.tsx";
/** Shared low-level button primitives. */
export { ButtonPrimitive, IconButtonPrimitive } from "./ButtonPrimitive.tsx";
/** Re-exported contracts for button primitives. */
export type {
  ButtonPrimitiveProps,
  ButtonPrimitiveSize,
  ButtonPrimitiveVariant,
  IconButtonPrimitiveProps,
} from "./ButtonPrimitive.tsx";
/** Shared checkbox component and props. */
export { Checkbox } from "./Checkbox.tsx";
/** Shared low-level switch and checkbox primitives. */
export { CheckboxPrimitive, SwitchPrimitive } from "./ChoicePrimitives.tsx";
/** Re-exported contracts for choice primitives. */
export type {
  CheckboxPrimitiveProps,
  CheckboxPrimitiveSize,
  SwitchPrimitiveProps,
  SwitchPrimitiveSize,
} from "./ChoicePrimitives.tsx";
/** Shared dashboard form primitives and class tokens. */
export {
  FormErrorText,
  FormHelpText,
  FormLabel,
  FormLabelText,
  FormOptional,
} from "./FormPrimitives.tsx";
export {
  formErrorClass,
  formHelpClass,
  formLabelClass,
  formOptionalClass,
} from "./FormPrimitiveStyles.ts";
/** Shared low-level field and form control primitives. */
export { FieldShell, InputPrimitive, TextareaPrimitive } from "./FieldPrimitives.tsx";
/** Re-exported contracts for field primitives. */
export type {
  FieldControlSize,
  FieldShellControlProps,
  FieldShellProps,
  InputPrimitiveProps,
  TextareaPrimitiveProps,
} from "./FieldPrimitives.tsx";
/** Shared low-level control trigger and listbox primitives. */
export { ControlTrigger, ListboxOption, ListboxPopover } from "./ListboxPrimitives.tsx";
/** Re-exported contracts for listbox primitives. */
export type {
  ControlTriggerProps,
  ListboxOptionProps,
  ListboxPopoverProps,
  ListboxPopoverRenderState,
} from "./ListboxPrimitives.tsx";
/** Shared low-level menu primitives. */
export { MenuItemPrimitive, MenuPrimitive } from "./MenuPrimitives.tsx";
/** Re-exported contracts for menu primitives. */
export type {
  MenuItemPrimitiveProps,
  MenuItemPrimitiveVariant,
  MenuOrigin,
  MenuPrimitiveProps,
  MenuPrimitiveRenderState,
} from "./MenuPrimitives.tsx";
/** Shared low-level surface and dialog footer primitives. */
export { DialogFooterPrimitive, SurfacePrimitive } from "./SurfacePrimitives.tsx";
/** Re-exported contracts for surface primitives. */
export type {
  DialogFooterPrimitiveAlign,
  DialogFooterPrimitiveDensity,
  DialogFooterPrimitiveProps,
  SurfacePrimitivePadding,
  SurfacePrimitiveProps,
  SurfacePrimitiveRadius,
  SurfacePrimitiveVariant,
} from "./SurfacePrimitives.tsx";
/** Shared form field wrapper composing label, error, hint and optional/required indicators. */
export { FormField } from "./FormField.tsx";
/** Re-exported props for `FormField`. */
export type { FormFieldProps } from "./FormField.tsx";
/** Shared dashboard section card with header (icon + title), body and optional footer. */
export { DashboardSection } from "./DashboardSection.tsx";
/** Re-exported props for `DashboardSection`. */
export type {
  DashboardSectionProps,
  DashboardSectionHeaderProps,
  DashboardSectionFooterProps,
  DashboardSectionItemProps,
} from "./DashboardSection.tsx";
/** Shared toggle switch component. */
export { ToggleSwitch } from "./ToggleSwitch.tsx";
/** Re-exported props for `ToggleSwitch`. */
export type { ToggleSwitchProps } from "./ToggleSwitch.tsx";
/** CodeMirror-based Markdown source editor with syntax highlighting. */
export { MarkdownEditor } from "./MarkdownEditor.tsx";
/** Re-exported props for `MarkdownEditor`. */
export type { MarkdownEditorProps } from "./MarkdownEditor.tsx";
/** CodeMirror-based JSON editor with syntax highlighting. */
export { JsonEditor } from "./JsonEditor.tsx";
/** Re-exported props for `JsonEditor`. */
export type { JsonEditorProps } from "./JsonEditor.tsx";
/** Re-exported props for `Checkbox`. */
export type { CheckboxProps } from "./Checkbox.tsx";
/** Shared single-select country code component and option helpers. */
export { CountryCodeSelect } from "./CountryCodeSelect.tsx";
export { createDefaultCountryCodeOptions } from "./CountryCodeOptions.ts";
/** Re-exported contracts for `CountryCodeSelect`. */
export type { CountryCodeOption } from "./CountryCodeOptions.ts";
export type { CountryCodeSelectProps } from "./CountryCodeSelect.tsx";
/** Shared multi-select component and related contracts. */
export { MultiSelect } from "./MultiSelect.tsx";
/** Re-exported contracts for `MultiSelect`. */
export type { MultiSelectMessages, MultiSelectOption, MultiSelectProps } from "./MultiSelect.tsx";
/** Shared region select component, helpers and contracts. */
export { RegionSelect } from "./RegionSelect.tsx";
export { REGION_FLAGS, createDefaultRegionOptions, createRegionOptions } from "./RegionOptions.ts";
/** Re-exported contracts for `RegionSelect`. */
export type { RegionCode, RegionSelectMessages, RegionSelectProps } from "./RegionSelect.tsx";
export type { RegionSelectOption } from "./RegionOptions.ts";
/** Shared social media editor component and contracts. */
export { SocialMediaEditor, getSocialMediaEditorMessages } from "./SocialMediaEditor.tsx";
/** Re-exported contracts for `SocialMediaEditor`. */
export type { SocialMediaEditorMessages, SocialMediaEditorProps } from "./SocialMediaEditor.tsx";
/** Read-only social media icon links (server-renderable). */
export { SocialMediaIcons } from "./SocialMediaIcons.tsx";
export type { SocialMediaIconsProps } from "./SocialMediaIcons.tsx";
/** Social media platform registry (ordered list + O(1) map). */
export { PLATFORMS, PLATFORM_MAP } from "./social-media-platforms.ts";
export type { PlatformDef } from "./social-media-platforms.ts";
/** Shared payment method editor and icon registry. */
export { PaymentMethodsEditor } from "./PaymentMethodsEditor.tsx";
export type {
  PaymentMethodsEditorMessages,
  PaymentMethodsEditorProps,
} from "./PaymentMethodsEditor.tsx";
export { PaymentMethodIcons } from "./PaymentMethodIcons.tsx";
export type { PaymentMethodIconsProps } from "./PaymentMethodIcons.tsx";
export { getSelectablePaymentMethods } from "./payment-method-selection.ts";
export { getPaymentMethodLabel, PAYMENT_METHOD_MAP, PAYMENT_METHODS } from "./payment-methods.ts";
export type { PaymentMethodDef, PaymentMethodLocale } from "./payment-methods.ts";
/** Shared tab navigation component. */
export { Tabs, TabList, TabTrigger, TabContent } from "./Tabs.tsx";
/** Re-exported props for Tabs. */
export type { TabsProps, TabListProps, TabTriggerProps, TabContentProps } from "./Tabs.tsx";
/** Shared low-level tab primitives with roving keyboard behavior. */
export {
  TabListPrimitive,
  TabPanelPrimitive,
  TabsPrimitive,
  TabTriggerPrimitive,
} from "./TabsPrimitives.tsx";
/** Re-exported contracts for tab primitives. */
export type {
  TabListPrimitiveProps,
  TabPanelPrimitiveProps,
  TabsActivationMode,
  TabsOrientation,
  TabsPrimitiveProps,
  TabTriggerPrimitiveProps,
} from "./TabsPrimitives.tsx";
/** Shared low-level segmented control primitive. */
export { SegmentedControlPrimitive } from "./SegmentedControlPrimitive.tsx";
/** Re-exported contracts for segmented control primitive. */
export type {
  SegmentedControlPrimitiveOption,
  SegmentedControlPrimitiveProps,
  SegmentedControlPrimitiveSize,
  SegmentedControlPrimitiveVariant,
} from "./SegmentedControlPrimitive.tsx";
/** Focal point overlay and drag hook for image cropping control. */
export { FocalPointOverlay, useFocalPointDrag } from "./FocalPointOverlay.tsx";
/** Shared shop edit form and value contracts. */
export { ShopEditForm } from "./ShopEditForm.tsx";
export { EMPTY_SHOP_FORM_VALUE } from "./ShopEditFormModel.ts";
/** Re-exported contracts for `ShopEditForm`. */
export type { ShopEditFormMessages, ShopEditFormProps } from "./ShopEditForm.tsx";
export type { ShopEditFormValue } from "./ShopEditFormModel.ts";
