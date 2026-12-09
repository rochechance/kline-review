import React from 'react';
import { useToolDrag, dashArrayFor, type DragStart } from './shared';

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
  onDragStart?: DragStart;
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
  const { bodyCursorClass, anchorClass, handleBodyPointerDown, handleBodyMouseDown, handleAnchorPointerDown, handleAnchorMouseDown } =
    useToolDrag(interactive, draggable, onDragStart);
  const dashArray = dashArrayFor(lineStyle);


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
      
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="transparent"
        strokeWidth={Math.max(16, lineWidth + 12)}
        className={bodyCursorClass}
      />

      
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
