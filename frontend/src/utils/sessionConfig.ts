/**
 * Trading Session & Dual-Chart Configuration
 * 
 * Supports 3-session linkage based on Beijing Time (UTC+8):
 * 1. 07:15 – 15:15 (Asian / 亚盘): JP225 (日经225) + USDJPY (美日)
 * 2. 15:15 – 21:30 (European / 欧盘): GER30 (德指) + EURUSD (欧美)
 * 3. 21:30 – 02:00 (US / 美盘): SPX500 (标普500) + XAUUSD (黄金)
 */

export type SessionId = 'asian' | 'european' | 'us';

export interface SessionInfo {
  id: SessionId;
  name: string;
  tag: string;
  timeRange: string;
  topSymbol: string;
  topSymbolName: string;
  bottomSymbol: string;
  bottomSymbolName: string;
  description: string;
  badgeColor: string;
  accentColor: string;
}

export const TRADING_SESSIONS: Record<SessionId, SessionInfo> = {
  asian: {
    id: 'asian',
    name: '亚盘时段',
    tag: '亚盘',
    timeRange: '07:15 – 15:15',
    topSymbol: 'JP225',
    topSymbolName: '日经225 (JP225)',
    bottomSymbol: 'USDJPY',
    bottomSymbolName: '美元/日元 (USDJPY)',
    description: '07:15 日经正式开盘，美日早已开盘，两品种全程正常交易，直到 15:15 德指开盘瞬间换挡。',
    badgeColor: 'bg-amber-500/10 text-amber-500 border-amber-500/30',
    accentColor: '#f59e0b',
  },
  european: {
    id: 'european',
    name: '欧盘时段',
    tag: '欧盘',
    timeRange: '15:15 – 21:30',
    topSymbol: 'GER30',
    topSymbolName: '德国DAX30 (GER30)',
    bottomSymbol: 'EURUSD',
    bottomSymbolName: '欧元/美元 (EURUSD)',
    description: '15:15 德指一开盘立刻接棒，搭配欧美，全程覆盖整个欧洲时段，直到 21:30 美盘启动。',
    badgeColor: 'bg-blue-500/10 text-blue-500 border-blue-500/30',
    accentColor: '#3b82f6',
  },
  us: {
    id: 'us',
    name: '美盘时段',
    tag: '美盘',
    timeRange: '21:30 – 02:00',
    topSymbol: 'SPX500',
    topSymbolName: '标普500 (SPX500)',
    bottomSymbol: 'XAUUSD',
    bottomSymbolName: '现货黄金 (XAUUSD)',
    description: '21:30 美国数据与美股开盘阶段接棒，标普与黄金全程正常交易，做到凌晨 02:00 收工。',
    badgeColor: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30',
    accentColor: '#10b981',
  },
};

export const SYMBOL_NAME_MAP: Record<string, string> = {
  JP225: '日经225',
  USDJPY: '美元/日元',
  GER30: '德国DAX30',
  DEUIDXEUR: '德国DAX30',
  EURUSD: '欧元/美元',
  SPX500: '标普500',
  ES: '标普500期货',
  XAUUSD: '现货黄金',
  BTCUSDT: 'BTC/USDT',
  ETHUSDT: 'ETH/USDT',
  NQ: '纳指100',
  YM: '道琼斯30',
  RTY: '罗素2000',
  CL: '原油',
  NG: '天然气',
  XAGUSD: '白银',
  GBPUSD: '英镑/美元',
  AUDUSD: '澳元/美元',
};

export function getSymbolDisplayName(symbol: string): string {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const zhName = SYMBOL_NAME_MAP[clean];
  if (zhName) {
    return `${clean} (${zhName})`;
  }
  return clean;
}

export interface BeijingTimeInfo {
  hours: number;
  minutes: number;
  seconds: number;
  totalMinutes: number;
  timeStr: string;
  fullTimeStr: string;
  isOvernightRest: boolean;
}

/**
 * Calculate current Beijing Time (UTC+8) accurately.
 */
export function getBeijingTime(date: Date = new Date()): BeijingTimeInfo {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const beijingDate = new Date(utcMs + 8 * 3600000);
  const hours = beijingDate.getHours();
  const minutes = beijingDate.getMinutes();
  const seconds = beijingDate.getSeconds();
  const totalMinutes = hours * 60 + minutes;

  const pad = (n: number) => String(n).padStart(2, '0');
  const timeStr = `${pad(hours)}:${pad(minutes)}`;
  const fullTimeStr = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;

  // Overnight rest between 02:00 (120) and 07:15 (435)
  const isOvernightRest = totalMinutes >= 120 && totalMinutes < 435;

  return {
    hours,
    minutes,
    seconds,
    totalMinutes,
    timeStr,
    fullTimeStr,
    isOvernightRest,
  };
}

/**
 * Detect current session according to Beijing Time (UTC+8):
 * - 07:15 – 15:15: Asian
 * - 15:15 – 21:30: European
 * - 21:30 – 02:00: US
 * - 02:00 – 07:15: Defaults to Asian (preparing for Asian open)
 */
export function detectTradingSession(totalMinutes: number): SessionId {
  // 07:15 is 7*60 + 15 = 435
  // 15:15 is 15*60 + 15 = 915
  // 21:30 is 21*60 + 30 = 1290
  // 02:00 is 2*60 = 120

  if (totalMinutes >= 435 && totalMinutes < 915) {
    return 'asian';
  }
  if (totalMinutes >= 915 && totalMinutes < 1290) {
    return 'european';
  }
  if (totalMinutes >= 1290 || totalMinutes < 120) {
    return 'us';
  }
  // 02:00 - 07:15 overnight rest: prepare Asian
  return 'asian';
}
