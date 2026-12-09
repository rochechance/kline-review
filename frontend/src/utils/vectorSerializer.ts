/**
 * Canonical standard drawing types supported by the vector serializer and chart overlay
 */
export type StandardDrawingType =
  | 'trendline'
  | 'ray'
  | 'rect'
  | 'fibonacci'
  | 'position'
  | 'text'
  | 'measure';

/**
 * Legacy / toolbar alias types mapped to standard canonical types
 */
export type DrawingTypeAlias =
  | 'horizontal-ray'
  | 'rectangle'
  | 'risk-reward';

export type DrawingType = StandardDrawingType | DrawingTypeAlias;

export type NormalizedDrawingType = StandardDrawingType;

export const DRAWING_TYPE_ALIASES: Record<DrawingTypeAlias, StandardDrawingType> = {
  'horizontal-ray': 'ray',
  'rectangle': 'rect',
  'risk-reward': 'position',
};

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface DrawingProperties {
  color?: string;
  lineWidth?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  fillColor?: string;
  fillOpacity?: number;
  direction?: 'long' | 'short';
  entryPrice?: number;
  targetPrice?: number;
  stopPrice?: number;
  riskRewardRatio?: number;
  [key: string]: any;
}

export interface DrawingItem {
  id: string;
  type: DrawingType;
  points: DrawingPoint[];
  properties?: DrawingProperties;
  createdBarIndex?: number;
  createdTime?: number;
}

export interface SerializedDrawing {
  id: string;
  type: NormalizedDrawingType;
  points: DrawingPoint[];
  properties: DrawingProperties;
  version: number;
  createdBarIndex?: number;
  createdTime?: number;
}

export function escapeXml(unsafe: string): string {
  if (unsafe === undefined || unsafe === null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeDrawingType(type: DrawingType | string): NormalizedDrawingType {
  if (type in DRAWING_TYPE_ALIASES) {
    return DRAWING_TYPE_ALIASES[type as DrawingTypeAlias];
  }
  return type as NormalizedDrawingType;
}

export function serializeDrawingToVector(drawing: DrawingItem): SerializedDrawing {
  const normalizedType = normalizeDrawingType(drawing.type);
  const properties: DrawingProperties = { ...(drawing.properties || {}) };

  if (normalizedType === 'position') {
    const entryPrice =
      properties.entryPrice ?? (drawing.points[0] ? drawing.points[0].price : 0);
    const targetPrice =
      properties.targetPrice ??
      (drawing.points[1] ? drawing.points[1].price : entryPrice);
    const defaultStop =
      entryPrice - (targetPrice - entryPrice) * 0.5;
    const stopPrice =
      properties.stopPrice ??
      (drawing.points[2] ? drawing.points[2].price : defaultStop);

    const direction: 'long' | 'short' =
      properties.direction ?? (targetPrice >= entryPrice ? 'long' : 'short');

    const risk = Math.abs(entryPrice - stopPrice);
    const reward = Math.abs(targetPrice - entryPrice);
    const riskRewardRatio = risk > 0 ? Number((reward / risk).toFixed(2)) : 0;

    properties.direction = direction;
    properties.entryPrice = entryPrice;
    properties.targetPrice = targetPrice;
    properties.stopPrice = stopPrice;
    properties.riskRewardRatio = risk > 0 ? riskRewardRatio : (properties.riskRewardRatio ?? 0);
  }

  return {
    id: drawing.id,
    type: normalizedType,
    points: drawing.points.map((p) => ({ time: p.time, price: p.price })),
    properties,
    version: 1,
    createdBarIndex: drawing.createdBarIndex,
    createdTime: drawing.createdTime,
  };
}
