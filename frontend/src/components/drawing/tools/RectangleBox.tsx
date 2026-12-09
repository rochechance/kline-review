import React from 'react';

export interface RectangleBoxProps {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeColor?: string;
  fillColor?: string;
  lineWidth?: number;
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

export const RectangleBox: React.FC<RectangleBoxProps> = ({
  id,
  x1,
  y1,
  x2,
  y2,
  strokeColor = '#2962ff',
  fillColor = 'rgba(41, 98, 255, 0.2)',
  lineWidth = 1.5,
  selected = false,
  interactive = true,
  draggable,
  onSelect,
  onDragStart,
  dataTestId,
}) => {
  const isDraggable = interactive && (draggable ?? true);
  const bodyCursorClass = interactive ? (isDraggable ? 'cursor-move' : 'cursor-pointer') : undefined;
  const rx = Math.min(x1, x2);
  const ry = Math.min(y1, y2);
  const rw = Math.max(Math.abs(x2 - x1), 1);
  const rh = Math.max(Math.abs(y2 - y1), 1);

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

  const handleAnchorPointerDown = (e: React.PointerEvent, anchorIndex: number) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-anchor', anchorIndex);
  };

  const handleAnchorMouseDown = (e: React.MouseEvent, anchorIndex: number) => {
    if (!interactive) return;
    e.stopPropagation();
    onDragStart?.(e, 'move-anchor', anchorIndex);
  };

  // 4 corners:
  // 0: (x1, y1) [point 0]
  // 1: (x2, y2) [point 1]
  // 2: (x1, y2)
  // 3: (x2, y1)
  const anchors = [
    { x: x1, y: y1, idx: 0, cursor: 'cursor-nwse-resize' },
    { x: x2, y: y2, idx: 1, cursor: 'cursor-nwse-resize' },
    { x: x1, y: y2, idx: 2, cursor: 'cursor-nesw-resize' },
    { x: x2, y: y1, idx: 3, cursor: 'cursor-nesw-resize' },
  ];

  return (
    <g
      id={id}
      data-testid={dataTestId || `drawing-rect-${id}`}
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
      <rect
        x={rx}
        y={ry}
        width={rw}
        height={rh}
        fill={fillColor}
        stroke={strokeColor}
        strokeWidth={lineWidth}
        className={bodyCursorClass}
      />

      {/* Anchor handles when selected */}
      {selected &&
        anchors.map(({ x, y, idx, cursor }) => (
          <g
            key={idx}
            className={
              isDraggable
                ? `${cursor} hover:scale-125 transition-transform`
                : interactive
                ? 'cursor-pointer'
                : 'pointer-events-none'
            }
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-rect-anchor-${id}-${idx}`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, idx) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, idx) : undefined}
          >
            <circle cx={x} cy={y} r={12} fill="transparent" />
            <circle cx={x} cy={y} r={5} fill="#ffffff" stroke={strokeColor} strokeWidth={2} />
          </g>
        ))}
    </g>
  );
};
