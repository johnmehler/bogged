import React from 'react';
import { MARKET_TICKER_ITEMS } from '../game/lore';

export const MarketTicker: React.FC = () => {
  const items = [...MARKET_TICKER_ITEMS, ...MARKET_TICKER_ITEMS];
  return (
    <div className="ticker-bar" aria-label="Bogged Quantum Market Ticker">
      <div className="ticker-badge">LIVE // CRAB-17 TERMINAL</div>
      <div className="ticker-viewport">
        <div className="ticker-track">
          {items.map((item, idx) => (
            <div key={idx} className="ticker-item">
              <span className="ticker-sym">{item.symbol}</span>
              <span className={item.up ? 'ticker-up' : 'ticker-down'}>
                {item.up ? '▲' : '▼'} {item.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
