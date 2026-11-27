import type { SurgeryStage } from './types';

export const LORE_BONUS_WORDS = new Set([
  'CRAB',
  'BOGGED',
  'DUMP',
  'PUMP',
  'CALL',
  'PHONE',
  'CHIN',
  'FACE',
  'LIPS',
  'MOON',
  'VOID',
  'CELL',
  'GENE',
  'TWIN',
  'TWINS',
  'CLONE',
  'QUANTUM',
  'CYBER',
  'LASER',
  'VITAL',
  'WARP',
  'RING',
  'DEAL',
  'SELL',
  'HOLD',
  'REKT',
  'COIN',
  'CASH',
  'BANK',
  'CHEEK',
  'BOTOX',
  'PARIS',
  'GIFT',
]);

export const SURGERY_STAGES: SurgeryStage[] = [
  {
    level: 0,
    minProgress: 0,
    name: 'Pre-Bogged Mortal',
    subtitle: 'Unaugmented Twin',
    procedure: 'Baseline human symmetry. Zero dermal filler detected.',
  },
  {
    level: 1,
    minProgress: 0.15,
    name: 'Subtle Cheek Filler',
    subtitle: 'Zygomatic Primer',
    procedure: '2mL hyaluronic acid injected. Retail traders feel uneasy.',
  },
  {
    level: 2,
    minProgress: 0.30,
    name: 'Chin Implant',
    subtitle: 'Mandibular Extension',
    procedure: 'Sculpted cleft chin online. Vitalik receives a strange phone call.',
  },
  {
    level: 3,
    minProgress: 0.50,
    name: 'Zygomatic Ascent',
    subtitle: 'Full Bogdanoff Contour',
    procedure: 'Cheekbones now cast their own gravitational shadow.',
  },
  {
    level: 4,
    minProgress: 0.70,
    name: 'Quantum Jawline',
    subtitle: 'Non-Euclidean Aesthetics',
    procedure: 'Quantum immortality unlocked. Can dump markets across timelines.',
  },
  {
    level: 5,
    minProgress: 0.85,
    name: 'Crab-17 Symbiosis',
    subtitle: 'Syndicate Overlord',
    procedure: 'CRAB-17 protocol synced. Direct hotline to every exchange.',
  },
  {
    level: 6,
    minProgress: 1.0,
    name: 'OMEGA BOGDANOFF',
    subtitle: 'Maximum Surgery Achieved',
    procedure: '100% pure sculptural perfection. He bought? DUMP IT.',
  },
];

export function getSurgeryStage(progress: number): SurgeryStage {
  let current = SURGERY_STAGES[0];
  for (const stage of SURGERY_STAGES) {
    if (progress >= stage.minProgress) {
      current = stage;
    }
  }
  return current;
}

export const PHONE_CALL_QUOTES = [
  'He bought? Dump it.',
  'He sold? Pump it.',
  'Activate Crab-17.',
  'Quantum immortality is online.',
  'Increase cheekbone density by 14%.',
  'Call Vitalik. Tell him to pause the chain.',
  'He is looking at the 5-minute chart. Liquidate.',
  'Deploy the mandibular enhancement.',
  'Rothschild just pinged the Quantum node.',
  'Do not let Sminem see the order book.',
];

export const MARKET_TICKER_ITEMS = [
  { symbol: 'CRAB-17', value: '+420.69%', up: true },
  { symbol: 'QTM/USD', value: 'ENTANGLED', up: true },
  { symbol: 'BOG', value: 'DUMPING', up: false },
  { symbol: 'CHEEK', value: 'ATH $9,999', up: true },
  { symbol: 'RETAIL', value: 'LIQUIDATED', up: false },
  { symbol: 'VITALIK', value: 'ON HOLD', up: false },
  { symbol: 'SMINEM', value: 'CONTAINED', up: true },
  { symbol: 'CHIN-IDX', value: '+88.4%', up: true },
  { symbol: 'LIPS', value: 'OVERINFLATED', up: true },
];
