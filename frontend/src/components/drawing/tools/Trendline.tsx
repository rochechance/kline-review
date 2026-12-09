import React from 'react';

export interface TrendlineProps {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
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

export const Trendline: React.FC<TrendlineProps> = ({
  id,
  x1,
  y1,
  x2,
  y2,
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
    ? 'cursor-nwse-resize hover:scale-125 transition-transform'
    : interactive
    ? 'cursor-pointer'
    : 'pointer-events-none';
  const dashArray =
    lineStyle === 'dashed' ? '6,4' : lineStyle === 'dotted' ? '2,2' : undefined;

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

  return (
    <g
      id={id}
      data-testid={dataTestId || `drawing-trendline-${id}`}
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
      {/* Invisible wider stroke for easier clicking / hovering / dragging */}
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="transparent"
        strokeWidth={Math.max(16, lineWidth + 12)}
        className={bodyCursorClass}
      />

      {/* Visible line */}
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={color}
        strokeWidth={lineWidth}
        strokeDasharray={dashArray}
        strokeLinecap="round"
        className={bodyCursorClass}
      />

      {/* Anchor handles when selected */}
      {selected && (
        <>
          <g
            className={anchorClass}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-trendline-anchor-${id}-0`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 0) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 0) : undefined}
          >
            <circle cx={x1} cy={y1} r={12} fill="transparent" />
            <circle cx={x1} cy={y1} r={5} fill="#ffffff" stroke={color} strokeWidth={2} />
          </g>
          <g
            className={anchorClass}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-trendline-anchor-${id}-1`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 1) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 1) : undefined}
          >
            <circle cx={x2} cy={y2} r={12} fill="transparent" />
            <circle cx={x2} cy={y2} r={5} fill="#ffffff" stroke={color} strokeWidth={2} />
          </g>
        </>
      )}
    </g>
  );
};
