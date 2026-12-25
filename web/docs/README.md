# 反応TD Web — フェーズ01の準備

ゲーム仕様を実装する前の Vite + strict TypeScript / Canvas 2D 骨格です。
敵・射撃・属性効果・ウェーブ・コライダー・経済・保存データは未実装。
中央タワーは描画用の図形です。HP・射程・ワールド寸法を持ちません。

## 起動と検証（PowerShell）

```powershell
Set-Location 'C:\My project\web'
npm ci
npx playwright install chromium
npm run dev
```

開発サーバーが表示するローカルURLを開きます。終了は Ctrl+C。

| コマンド | 内容 |
| --- | --- |
| `npm run check:architecture` | 層の依存方向・sim内の外部依存/非決定性を検査 |
| `npm run typecheck` | アプリ/テストとDOMを除外したsimのstrict型検査 |
| `npm test` | Vitestを1回実行 |
| `npm run test:watch` | Vitestを監視実行 |
| `npm run check` | 依存方向・型・単体テストの一括実行 |
| `npm run build` | 依存方向・型検査後にdistを生成 |
| `npm run preview -- --port 4173` | ビルド済みdistをローカル配信 |
| `npm run test:e2e` | 本番ビルド・サーバー起動・Chromium E2E・停止を自動実行 |
| `npm run screenshot` | screenshotテストでPNGを取得（同じE2E） |
| `npx playwright show-report` | HTMLレポートを開く |

E2E用ポート4173は空けてください。既存サーバーを再利用せず、今回のビルドを検証します。
スクリーンショットは `web/artifacts/battlefield.png`、実行ログは `web/test-results/`、HTMLレポートは `web/playwright-report/`。
これらとnode_modules、distはGit管理対象外。画像はE2Eレポートにも添付します。
今回はChromiumを対象にしています。他ブラウザーの受け入れ済みという意味ではありません。

## 構成

```text
main.ts → ui/        → sim/
        → render/    → sim/
        → platform/  → sim/
```

同一層内のimportは可。外側3層間の相互import、mainからsimへの直接import、simから外側へのimportは禁止。
mainは配線だけを担当。simは外部パッケージにも依存しません。保存は`StoragePort`境界のみ、入力は`InputSource`とアイドル入力のみです。
キーバインド・マウスのワールド座標変換・localStorageへの自動保存は導入していません。

`scripts/check-architecture.mjs` はTypeScript ASTで静的import/export、型import、import()、require()を検査します。
非リテラルのモジュール読込・実行時コード生成・三重スラッシュ参照も禁止します。
simではMath.randomを含むMathアクセス（決定論的なimulを除く）、Date、performance、crypto、DOM/globalThisへの依存を検出します。
追加で`tsconfig.sim.json`からDOM/Node型を外しています。これは通常のコード規約検査で、敵対的コードのサンドボックスではありません。
TypeScript 5.9.3はこの検査で使うCompiler APIと合わせて固定。依存更新時は検査とその負例テストも実行してください。

## 時刻・乱数・描画

固定ステップ60Hzは2026-12-25のユーザー回答で確定。1ステップごとにtickを1増やし、時刻はtick/60から求めます。
stepは入力スナップショットをコピーして記録するだけで、ゲーム効果を実行しない純粋関数です。
乱数はuint32シード必須のxorshift32。0シードは固定の非ゼロ状態に対応させ、同じシードなら同じ列を返します。暗号用途ではありません。
初期ゲームシードを仮決めせず、現在の画面では乱数を消費しません。
platformのRAFが経過時間を蓄積して固定刻みを呼びます。非表示タブの間は時計を停止し、復帰時に裏で経過した時間を追いつかせません（骨格のホスト動作。将来のランの停止/復帰仕様ではありません）。
renderはreadonlyかつfreezeされた状態を読み、Canvasの描画領域だけを変更します。
背景色・図形サイズ・UI余白・フォントはこの骨格のCSSピクセルによる表示用で、仕様のゲーム座標・当たり判定・確定フォント値ではありません。

## 仕様の参照と残件

正本はリポジトリの`めも/`。最新採用/反映記録を、個別メモ・工程表の旧記述より優先します。
指定された工程表冒頭〜第3節フェーズ01と、未決定事項まとめ第1節を確認済み。今回の範囲はK00〜K02に入る前のWeb基盤準備であり、フェーズ01のゲーム実装完了ではありません。

確認した食い違い（メモは変更していません）：

- 工程表K02の旧「最寄り照準・空白クリック解除は提案」は後の採用記録と状態が異なります。入力ゲーム仕様自体は未実装です。
- 工程表はUnity/Play Modeを前提としますが、今回の明示依頼に従いWebのみ検証。Unity受け入れを達成したとは扱いません。
- 敵目録の直近の第2世代HP継承決定と、工程表旧文の分裂子データ保留は同期されていません。骨格に敵データを入れていないため補完していません。

固定タイムステップの質問は60Hzで解消。今回の骨格完成を妨げる未決定はありません。
実ゲーム着手前の残件は元メモのとおり：追加弾確率式の接続、反応境界・不足データ、ボス構成表、入力座標系のWeb実装、保存形式、最低端末等。
未決定値をゲームの既定値へ埋めていません。ブラウザー対応範囲・実ゲームの停止/再開・入力バインドは次の実装時に仕様照合が必要です。

公式ツール資料：[Vite](https://vite.dev/guide/)、[Vitest](https://vitest.dev/guide/)、[Playwright](https://playwright.dev/docs/intro)。
Unity凍結の基準は [UNITY_FREEZE.md](UNITY_FREEZE.md) を参照。
