import type React from 'react';
export type DragStart = (
  e: React.PointerEvent | React.MouseEvent,
  mode: 'move-whole' | 'move-anchor',
  anchorIndex?: number
) => void;
export function useToolDrag(interactive: boolean, draggable: boolean | undefined, onDragStart?: DragStart) {
  const isDraggable = interactive && (draggable ?? true);
  const bodyCursorClass = interactive ? (isDraggable ? 'cursor-move' : 'cursor-pointer') : undefined;
  const anchorClass = isDraggable
    ? 'cursor-move hover:scale-125 transition-transform'
    : interactive
    ? 'cursor-pointer'
    : 'pointer-events-none';
  const down = (mode: 'move-whole' | 'move-anchor', idx?: number) => (e: React.PointerEvent | React.MouseEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, mode, idx);
  };
  return {
    isDraggable,
    bodyCursorClass,
    anchorClass,
    handleBodyPointerDown: down('move-whole'),
    handleBodyMouseDown: down('move-whole'),
    handleAnchorPointerDown: (e: React.PointerEvent, idx: number) => down('move-anchor', idx)(e),
    handleAnchorMouseDown: (e: React.MouseEvent, idx: number) => down('move-anchor', idx)(e),
  };
}
export const dashArrayFor = (s?: string) => (s === 'dashed' ? '6,4' : s === 'dotted' ? '2,2' : undefined);
