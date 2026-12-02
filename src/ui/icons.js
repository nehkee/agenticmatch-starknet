// Small inline SVG marks for networks, coins and plan features (no emoji, no external assets).

const circle = (bg, inner, size = 28) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="${bg}"/>${inner}</svg>`;

const ETH_GLYPH = '<path d="M16 5l-6.5 11L16 20l6.5-4z" fill="#fff" opacity=".95"/><path d="M16 21.3l-6.5-4L16 27l6.5-9.7z" fill="#fff" opacity=".75"/>';

export const NETWORK_ICONS = {
  starknet: circle('#0C0C4F', '<path d="M9 19.5c2.2 3.7 6.9 4.6 10.3 2.4 1.7-1.1 2.8-2.7 4.7-3.4-3.1-.6-5.2.9-7.5 1.7-2.6.9-5.4.4-7.5-.7z" fill="#EC796B"/><path d="M23 12.5c-2.2-3.7-6.9-4.6-10.3-2.4-1.7 1.1-2.8 2.7-4.7 3.4 3.1.6 5.2-.9 7.5-1.7 2.6-.9 5.4-.4 7.5.7z" fill="#fff"/><circle cx="22.5" cy="9.5" r="1.2" fill="#fff"/>'),
  ethereum: circle('#627EEA', ETH_GLYPH),
  base: circle('#0052FF', '<path d="M16 26a10 10 0 1 0-9.9-11.4h13.2v2.8H6.1A10 10 0 0 0 16 26z" fill="#fff"/>'),
  solana: circle('#0B0B12', '<defs><linearGradient id="sg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#9945FF"/><stop offset="1" stop-color="#14F195"/></linearGradient></defs><path d="M10.5 20.6h12.8l-2 2.2H8.5zM10.5 9.2h12.8l-2 2.2H8.5zM21.3 14.9H8.5l2 2.2h12.8z" fill="url(#sg)"/>'),
  bitcoin: circle('#F7931A', '<text x="16" y="22" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="17" fill="#fff">₿</text>'),
};

export const COIN_ICONS = {
  STRK: circle('#0C0C4F', '<text x="16" y="20.5" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="10" fill="#EC796B">STRK</text>', 22),
  ETH: circle('#627EEA', ETH_GLYPH, 22),
  USDC: circle('#2775CA', '<text x="16" y="21.5" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="15" fill="#fff">$</text>', 22),
  USDT: circle('#26A17B', '<text x="16" y="21.5" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="15" fill="#fff">₮</text>', 22),
  SOL: NETWORK_ICONS.solana.replace('width="28" height="28"', 'width="22" height="22"').replace('id="sg"', 'id="sg2"').replace('url(#sg)', 'url(#sg2)'),
  BTC: NETWORK_ICONS.bitcoin.replace('width="28" height="28"', 'width="22" height="22"'),
};

const line = (d) =>
  `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

export const FEATURE_ICONS = {
  chat: line('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/>'),
  photo: line('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3.2"/><path d="M8 5l1.5-2h5L16 5"/>'),
  voice: line('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  lock: line('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  check: line('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  wallet: line('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18v4"/><rect x="3" y="7" width="18" height="12" rx="2.5"/><circle cx="16.5" cy="13" r="1.2" fill="currentColor"/>'),
  copy: line('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>'),
  back: line('<path d="M15 18l-6-6 6-6"/>'),
  spark: line('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
};
