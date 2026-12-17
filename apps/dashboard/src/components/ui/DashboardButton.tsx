import { IconButtonPrimitive, type IconButtonPrimitiveProps } from "@lmaa/ui/button-primitives";

export {
  ButtonPrimitive as DashboardButton,
  type ButtonPrimitiveProps as DashboardButtonProps,
  type ButtonPrimitiveSize as DashboardButtonSize,
  type ButtonPrimitiveVariant as DashboardButtonVariant,
} from "@lmaa/ui/button-primitives";

export type DashboardIconButtonProps = Omit<IconButtonPrimitiveProps, "size" | "variant"> &
  Pick<IconButtonPrimitiveProps, "size" | "variant">;

export function DashboardIconButton(props: DashboardIconButtonProps) {
  return <IconButtonPrimitive {...(props as IconButtonPrimitiveProps)} />;
}
