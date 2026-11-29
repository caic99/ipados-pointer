import { Dispatch, MutableRefObject, SetStateAction } from 'react';

export type CursorType = 'default' | 'button' | 'text' | 'crosshair';

export type InteractionVariant = 'lift' | 'highlight' | 'hover' | null;

export interface Rect {
  width: number;
  height: number;
  top: number;
  left: number;
}

export interface HoverState {
  isHovered: boolean;
  type: CursorType;
  rect: Rect;
  borderRadius?: number;
  variant?: InteractionVariant;
  magneticStrength?: number;
  isPressed?: boolean;
  element?: HTMLElement | null; // hovered element (used for text caret snapping)
  getRect?: () => Rect; // re-measures the hovered element (scroll / resize while hovering)
}

export interface PointerContextType {
  hoverState: HoverState;
  setHoverState: Dispatch<SetStateAction<HoverState>>;
  // The on-screen cursor element, so hover targets can morph out of it.
  cursorRef: MutableRefObject<HTMLDivElement | null>;
}