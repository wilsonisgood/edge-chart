import Plugin from '../src/main.js';
const app = { vault: { adapter: {
  exists: async () => true,
  read: async () => JSON.stringify({ updated: Date.now() - 120000, mode: 'live', status: { A1: { sym: 'ETHUSDT', price: 1624.3, gate: '空 ADX✓', shadow: { state: 'flat' } }, 'B1b-BTC': { sym: 'BTCUSDT', price: 57719, gate: '空', shadow: { state: 'short', entry: 56268.8 } } }, managed: {} }),
} }, workspace: {} };
const plugin = new Plugin(app);
await plugin.onload();
if (location.hash.startsWith('#fakekeys')) {
  // ⛔ 測試殼專用：簽章端點全部換成假的，按「確認送出」不會碰交易所
  plugin.settings.mode = 'testnet'; plugin.settings.testnet = { key: 'x', secret: 'y' };
  const api = plugin.api, log = (n) => async (...a) => { console.log('[FAKE]', n, a); return n === 'market' ? { avgPrice: '1624.3' } : { algoId: 1 }; };
  api.equity = async () => 10000;
  const expo = location.hash === '#fakekeys-expo'; // 曝險型：ETH 多 1.5、只有停損（測「缺停利」警告與調倉）
  // 預設（#fakekeys）：兩個標的——ETH 空單（EP_A1 停損停利齊）、BTC 多單（EB_B1a-BTC 只有停損 ⇒ 缺停利警告）
  const ETH = { symbol: 'ETHUSDT', positionAmt: '-1.2', entryPrice: '1650.1', markPrice: '1624.3', unRealizedProfit: '30.96', liquidationPrice: '2410.5' };
  const BTC = { symbol: 'BTCUSDT', positionAmt: '0.05', entryPrice: '58000', markPrice: '57719', unRealizedProfit: '-14.05', liquidationPrice: '41000' };
  api.positions = async () => (expo ? [{ symbol: 'ETHUSDT', positionAmt: '1.5', entryPrice: '2100', markPrice: '1690', unRealizedProfit: '-615', liquidationPrice: '0' }] : [ETH, BTC]);
  api.openOrders = async () => [];
  api.openAlgoOrders = async () => (expo ? [{ symbol: 'ETHUSDT', side: 'SELL', orderType: 'STOP_MARKET', triggerPrice: '1500', closePosition: true, algoId: 8 }]
    : [{ symbol: 'ETHUSDT', side: 'BUY', orderType: 'STOP_MARKET', triggerPrice: '1700', closePosition: true, algoId: 9, clientAlgoId: 'EP_A1_mwql22hl' },
      { symbol: 'ETHUSDT', side: 'BUY', orderType: 'TAKE_PROFIT_MARKET', triggerPrice: '1250', closePosition: true, algoId: 10, clientAlgoId: 'EP_A1_mwql22hm' },
      { symbol: 'BTCUSDT', side: 'SELL', orderType: 'STOP_MARKET', triggerPrice: '55000', closePosition: true, algoId: 11, clientAlgoId: 'EB_B1a-BTC_mwql22hn' }]);
  for (const n of ['setup', 'market', 'limit', 'conditional', 'cancel', 'cancelAlgo', 'cancelAll']) api[n] = log(n);
  window.__calls = [];
  for (const n of ['setup', 'market', 'limit', 'conditional', 'cancelAll']) { const f = api[n]; api[n] = async (...a) => { window.__calls.push([n, ...a]); if (n === 'conditional' && a[2] === 'STOP_MARKET' && location.hash === '#fakekeys-stopfail') throw new Error('fake -2021'); return f(...a); }; }
  window.__fakeLog = true;
}
if (location.hash.includes('#fake-ai')) plugin.settings.ai = { provider: 'claude', keys: { claude: 'fake-key' }, models: {}, baseUrl: '', maxTokens: 4096 }; // 只放假 key，requestUrl 被 shim 攔截
const view = plugin._viewFactory({ app });
await view.onOpen();
window.__view = view; window.__plugin = plugin;
const blk = document.getElementById('block');
await plugin._block('strategy: A3-S1\ntf: 4h\nheight: 260\nbars: 400', blk, { addChild() {} });
