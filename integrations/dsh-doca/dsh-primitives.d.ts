/** Hand-written types for the host-provided UI primitives (kept to the surface in use). */
declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ComponentType, ReactNode, MouseEvent, FormEvent, ChangeEvent } from 'react'

  export interface IconProps {
    size?: number
    className?: string
  }
  export type Icon = ComponentType<IconProps>

  export interface ButtonProps {
    children?: ReactNode
    icon?: ReactNode
    onClick?: (event: MouseEvent<HTMLButtonElement>) => void
    type?: 'button' | 'submit'
    variant?: 'primary' | 'outline'
    size?: 'sm'
    className?: string
    disabled?: boolean
    'aria-pressed'?: boolean
    'aria-label'?: string
  }
  export const Button: ComponentType<ButtonProps>

  export interface InputProps {
    value?: string
    defaultValue?: string
    onChange?: (event: ChangeEvent<HTMLInputElement>) => void
    onSubmit?: (event: FormEvent<HTMLFormElement>) => void
    type?: 'search' | 'text' | 'password' | 'url'
    name?: string
    id?: string
    placeholder?: string
    inputMode?: 'url'
    autoCapitalize?: 'off'
    autoComplete?: string
    spellCheck?: boolean
    maxLength?: number
    required?: boolean
    disabled?: boolean
    icon?: ReactNode
    'aria-label'?: string
    'aria-describedby'?: string
  }
  export const Input: ComponentType<InputProps>

  export const StateDot: ComponentType<{ state?: 'idle' | 'ongoing' | 'done' | 'error'; size?: number }>

  export interface TooltipProps {
    label: string
    side?: 'top' | 'bottom' | 'left' | 'right'
    delayMs?: number
    portal?: boolean
    children: ReactNode
  }
  export const Tooltip: ComponentType<TooltipProps>

  export const IconChevronLeftOutlineRegular: Icon
  export const IconChevronRightOutlineRegular: Icon
  export const IconCloseOutlineRegular: Icon
  export const IconDeliverDocRegular: Icon
  export const IconGlobeOutlineRegular: Icon
  export const IconPanelLeftOutlineRegular: Icon
  export const IconPlusOutlineRegular: Icon
  export const IconRefreshOutlineRegular: Icon
  export const IconSettingsOutlineRegular: Icon
}
