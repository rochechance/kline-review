import React from 'react';
import { useToolDrag, dashArrayFor, type DragStart } from './shared';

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
  onDragStart?: DragStart;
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
  const { bodyCursorClass, anchorClass, handleBodyPointerDown, handleBodyMouseDown, handleAnchorPointerDown, handleAnchorMouseDown } =
    useToolDrag(interactive, draggable, onDragStart);
  const dashArray = dashArrayFor(lineStyle);

  const targetX = Math.max(width, x + 1000);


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
      
      <line
        x1={x}
        y1={y}
        x2={targetX}
        y2={y}
        stroke="transparent"
        strokeWidth={Math.max(16, lineWidth + 12)}
        className={bodyCursorClass}
      />

      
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

      
      <g
        className={anchorClass}
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
        data-testid={`drawing-ray-anchor-${id}`}
        onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 0) : undefined}
        onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 0) : undefined}
      >
        <circle cx={x} cy={y} r={12} fill="transparent" />
        <circle cx={x} cy={y} r={selected ? 5 : 4} fill="#ffffff" stroke={color} strokeWidth={2} />
      </g>
    </g>
  );
};
