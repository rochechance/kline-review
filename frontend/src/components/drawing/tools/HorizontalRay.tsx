import React from 'react';

export interface HorizontalRayProps {
  id: string;
  x: number;
  y: number;
  width?: number;
  color?: string;
  lineWidth?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  selected?: boolean;
  interactive?: boolean;
  draggable?: boolean;
  onSelect?: () => void;
  onDragStart?: (
    e: React.PointerEvent | React.MouseEvent,
    mode: 'move-whole' | 'move-anchor',
    anchorIndex?: number
  ) => void;
  dataTestId?: string;
}

export const HorizontalRay: React.FC<HorizontalRayProps> = ({
  id,
  x,
  y,
  width = 5000,
  color = '#2962ff',
  lineWidth = 2,
  lineStyle = 'solid',
  selected = false,
  interactive = true,
  draggable,
  onSelect,
  onDragStart,
  dataTestId,
}) => {
  const isDraggable = interactive && (draggable ?? true);
  const bodyCursorClass = interactive ? (isDraggable ? 'cursor-move' : 'cursor-pointer') : undefined;
  const anchorClass = isDraggable
    ? 'cursor-move hover:scale-125 transition-transform'
    : interactive
    ? 'cursor-pointer'
    : 'pointer-events-none';
  const dashArray =
    lineStyle === 'dashed' ? '6,4' : lineStyle === 'dotted' ? '2,2' : undefined;

  const targetX = Math.max(width, x + 1000);

  const handleBodyPointerDown = (e: React.PointerEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-whole');
  };

  const handleBodyMouseDown = (e: React.MouseEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-whole');
  };

  const handleAnchorPointerDown = (e: React.PointerEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-anchor', 0);
  };

  const handleAnchorMouseDown = (e: React.MouseEvent) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-anchor', 0);
  };

  return (
    <g
      id={id}
      data-testid={dataTestId || `drawing-ray-${id}`}
      className={
        interactive
          ? `${bodyCursorClass} group pointer-events-auto`
          : 'pointer-events-none cursor-crosshair'
      }
      onClick={
        interactive
          ? (e) => {
              e.stopPropagation();
              onSelect?.();
            }
          : undefined
      }
      onPointerDown={interactive ? handleBodyPointerDown : undefined}
      onMouseDown={interactive ? handleBodyMouseDown : undefined}
    >
      {/* Hit-test line */}
      <line
        x1={x}
        y1={y}
        x2={targetX}
        y2={y}
        stroke="transparent"
        strokeWidth={Math.max(16, lineWidth + 12)}
        className={bodyCursorClass}
      />

      {/* Visible ray line extending to the right */}
      <line
        x1={x}
        y1={y}
        x2={targetX}
        y2={y}
        stroke={color}
        strokeWidth={lineWidth}
        strokeDasharray={dashArray}
        className={bodyCursorClass}
      />

      {/* Anchor handle at origin */}
      <g
        className={anchorClass}
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
        data-testid={`drawing-ray-anchor-${id}`}
        onPointerDown={interactive ? handleAnchorPointerDown : undefined}
        onMouseDown={interactive ? handleAnchorMouseDown : undefined}
      >
        <circle cx={x} cy={y} r={12} fill="transparent" />
        <circle cx={x} cy={y} r={selected ? 5 : 4} fill="#ffffff" stroke={color} strokeWidth={2} />
      </g>
    </g>
  );
};
