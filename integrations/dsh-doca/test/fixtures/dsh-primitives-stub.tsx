/**
 * Plain-DOM stand-in for the host's UI primitives, which the plugin bundle never
 * carries (DSH provides them at runtime). Only what the surfaces pass through
 * matters here: button attributes and text, inputs, and the loading status.
 */
import type { ComponentType, ReactNode } from 'react'

type Props = { children?: ReactNode; icon?: ReactNode; [key: string]: unknown }

const passthrough: ComponentType<Props> = ({ children }) => <span data-icon="">{children}</span>

export const Button: ComponentType<Props> = ({ children, icon, variant, size, ...rest }) =>
  <button {...(rest as Record<string, unknown>)}>{icon}{children}</button>
export const Input: ComponentType<Props> = props => <input {...props} />
export const StateDot: ComponentType<Props> = () => <span data-statedot="" />
export const Tooltip: ComponentType<Props> = ({ children }) => <span>{children}</span>
export const IconChevronLeftOutlineRegular = passthrough
export const IconChevronRightOutlineRegular = passthrough
export const IconCloseOutlineRegular = passthrough
export const IconDeliverDocRegular = passthrough
export const IconGlobeOutlineRegular = passthrough
export const IconPanelLeftOutlineRegular = passthrough
export const IconPlusOutlineRegular = passthrough
export const IconRefreshOutlineRegular = passthrough
export const IconSettingsOutlineRegular = passthrough
