import React from 'react';

export interface PositionToolProps {
  id: string;
  startX: number;
  endX: number;
  entryY: number;
  targetY: number;
  stopY: number;
  entryPrice: number;
  targetPrice: number;
  stopPrice: number;
  direction?: 'long' | 'short';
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

export const PositionTool: React.FC<PositionToolProps> = ({
  id,
  startX,
  endX,
  entryY,
  targetY,
  stopY,
  entryPrice,
  targetPrice,
  stopPrice,
  direction,
  selected = false,
  interactive = true,
  draggable,
  onSelect,
  onDragStart,
  dataTestId,
}) => {
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(endX) ||
    !Number.isFinite(entryY) ||
    !Number.isFinite(targetY) ||
    !Number.isFinite(stopY) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(targetPrice) ||
    !Number.isFinite(stopPrice)
  ) {
    return null;
  }

  const isDraggable = interactive && (draggable ?? true);
  const bodyCursorClass = interactive ? (isDraggable ? 'cursor-move' : 'cursor-pointer') : undefined;
  const anchorClass = (resizeCursor: string) =>
    isDraggable
      ? `${resizeCursor} hover:scale-125 transition-transform`
      : interactive
      ? 'cursor-pointer'
      : 'pointer-events-none';

  const MIN_WIDTH = 100;
  const x = startX;
  const w = Math.max(endX - startX, MIN_WIDTH);

  const resolvedDirection =
    direction ?? (targetPrice >= entryPrice ? 'long' : 'short');

  const risk = Math.abs(entryPrice - stopPrice);
  const reward = Math.abs(targetPrice - entryPrice);
  const rr = risk > 0 ? reward / risk : 0;

  // Geometry for profit target and stop loss zones
  const targetTop = Math.min(entryY, targetY);
  const targetHeight = Math.max(Math.abs(entryY - targetY), 2);

  const stopTop = Math.min(entryY, stopY);
  const stopHeight = Math.max(Math.abs(entryY - stopY), 2);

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
      data-testid={dataTestId || `drawing-position-${id}`}
      className={
        interactive
          ? `${bodyCursorClass} group select-none pointer-events-auto`
          : 'select-none pointer-events-none cursor-crosshair'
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
      {/* Invisible overall background rect for reliable grabbing anywhere inside the position box */}
      <rect
        x={x}
        y={Math.min(targetTop, stopTop)}
        width={w}
        height={Math.max(targetTop + targetHeight, stopTop + stopHeight) - Math.min(targetTop, stopTop)}
        fill="transparent"
        className={bodyCursorClass}
      />

      {/* Profit Target Zone */}
      <rect
        x={x}
        y={targetTop}
        width={w}
        height={targetHeight}
        fill="none"
        stroke="#089981"
        strokeWidth={1}
        className={bodyCursorClass}
      />

      {/* Stop Loss Zone */}
      <rect
        x={x}
        y={stopTop}
        width={w}
        height={stopHeight}
        fill="none"
        stroke="#f23645"
        strokeWidth={1}
        className={bodyCursorClass}
      />

      {/* Entry Reference Line */}
      <line
        x1={x}
        y1={entryY}
        x2={x + w}
        y2={entryY}
        stroke="#758696"
        strokeWidth={1.5}
        strokeDasharray="4,3"
        className={bodyCursorClass}
      />

      {/* Target Price Boundary Line */}
      <line
        x1={x}
        y1={targetY}
        x2={x + w}
        y2={targetY}
        stroke="#089981"
        strokeWidth={1.5}
        className={bodyCursorClass}
      />

      {/* Stop Price Boundary Line */}
      <line
        x1={x}
        y1={stopY}
        x2={x + w}
        y2={stopY}
        stroke="#f23645"
        strokeWidth={1.5}
        className={bodyCursorClass}
      />

      {/* Centered Risk:Reward Badge & Labels */}
      <g transform={`translate(${x + w / 2}, ${entryY})`} className={bodyCursorClass}>
        {/* Background pill */}
        <rect
          x={-56}
          y={-12}
          width={112}
          height={24}
          rx={4}
          fill="#1e222d"
          stroke="#2a2e39"
          strokeWidth={1}
        />
        <text
          x={0}
          y={4}
          fill="#d1d4dc"
          fontSize={11}
          fontWeight={600}
          textAnchor="middle"
          fontFamily="system-ui, -apple-system, sans-serif"
        >
          Risk/Reward: {rr.toFixed(2)}
        </text>
      </g>

      {/* Target & Stop quick stats overlay */}
      <text
        x={x + 6}
        y={targetY + (resolvedDirection === 'long' ? 14 : -6)}
        fill="#089981"
        fontSize={10}
        fontWeight={500}
        fontFamily="monospace"
        className={bodyCursorClass}
      >
        Target: {targetPrice.toFixed(2)} (+{reward.toFixed(2)})
      </text>

      <text
        x={x + 6}
        y={stopY + (resolvedDirection === 'long' ? -6 : 14)}
        fill="#f23645"
        fontSize={10}
        fontWeight={500}
        fontFamily="monospace"
        className={bodyCursorClass}
      >
        Stop: {stopPrice.toFixed(2)} (-{risk.toFixed(2)})
      </text>

      {/* Selected handles */}
      {selected && (
        <>
          {/* 0: Entry start handle */}
          <g
            className={anchorClass('cursor-nwse-resize')}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-position-anchor-${id}-0`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 0) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 0) : undefined}
          >
            <circle cx={x} cy={entryY} r={12} fill="transparent" />
            <circle cx={x} cy={entryY} r={5} fill="#ffffff" stroke="#758696" strokeWidth={2} />
          </g>

          {/* 3: End duration handle */}
          <g
            className={anchorClass('cursor-ew-resize')}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-position-anchor-${id}-3`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 3) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 3) : undefined}
          >
            <circle cx={x + w} cy={entryY} r={12} fill="transparent" />
            <circle cx={x + w} cy={entryY} r={5} fill="#ffffff" stroke="#758696" strokeWidth={2} />
          </g>

          {/* 1: Target handle */}
          <g
            className={anchorClass('cursor-ns-resize')}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-position-anchor-${id}-1`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 1) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 1) : undefined}
          >
            <circle cx={x + w} cy={targetY} r={12} fill="transparent" />
            <circle cx={x + w} cy={targetY} r={5} fill="#ffffff" stroke="#089981" strokeWidth={2} />
          </g>

          {/* 2: Stop handle */}
          <g
            className={anchorClass('cursor-ns-resize')}
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
            data-testid={`drawing-position-anchor-${id}-2`}
            onPointerDown={interactive ? (e) => handleAnchorPointerDown(e, 2) : undefined}
            onMouseDown={interactive ? (e) => handleAnchorMouseDown(e, 2) : undefined}
          >
            <circle cx={x + w} cy={stopY} r={12} fill="transparent" />
            <circle cx={x + w} cy={stopY} r={5} fill="#ffffff" stroke="#f23645" strokeWidth={2} />
          </g>
        </>
      )}
    </g>
  );
};
