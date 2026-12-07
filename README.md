# Edge Chart（Obsidian 插件）

K 線＋策略疊加＋eric 指標（趨勢通道、波段过滤器、頂／底背離）＋Binance UM 下單，桌面與 iPhone。

## 用 BRAT 安裝

1. Obsidian 安裝社群插件 **BRAT**（Obsidian42 - BRAT）
2. BRAT → Add Beta plugin → 填 `wilsonisgood/edge-chart`
3. 到「第三方插件」啟用 **Edge Chart**

## 發版

改 `manifest.json` 的 `version` → commit → 推同名 tag（例 `git tag 0.2.1 && git push --tags`）；GitHub Actions 會 build 並建 Release（附 `main.js`、`manifest.json`、`styles.css`）。
