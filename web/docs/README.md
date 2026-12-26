# 反応TD Web

フェーズ05の接続範囲（残り7武器・超兵器10種の統合）まで実装しました。通常（ウェーブ）モードと開発用の戦闘試験モード、戦闘→精算→装備・売却・強化→保存→再起動→再出撃と、全10武器の発動を確認できます。ボス未実装の周回試作であり、正式配布や後続コンテンツの受け入れは別です。
実装範囲・出典・残件は [PHASE05.md](PHASE05.md)。フェーズ04は [PHASE04.md](PHASE04.md)。フェーズ03は [PHASE03.md](PHASE03.md)。フェーズ02は [PHASE02.md](PHASE02.md)、エフェクト・HUDの前倒し実装は [EFFECTS_HUD.md](EFFECTS_HUD.md)。フェーズ01の記録は [PHASE01.md](PHASE01.md) と [PHASE01_REMAINING.md](PHASE01_REMAINING.md)。Unity凍結は [UNITY_FREEZE.md](UNITY_FREEZE.md)。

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
スクリーンショットは `web/artifacts/phase01-battle.png`、`web/artifacts/phase02-wave.png`、`web/artifacts/phase03-weapons.png`、`web/artifacts/phase04-profile.png`、`web/artifacts/phase05-weapons.png` など、実行ログは `web/test-results/`、HTMLレポートは `web/playwright-report/`。
これらとnode_modules、distはGit管理対象外。画像はE2Eレポートにも添付します。
今回はChromiumを対象にしています。他ブラウザーの受け入れ済みという意味ではありません。


## 層と決定論

`main → (ui, render, platform) → sim`。外側3層間とsimから外側への依存を禁止。
AST検査は型import/動的import/requireも対象にし、Math.randomとその別名化、外部時計/DOMをsimから排除します。決定論的な計算用Math関数は明示許可。DOM/Nodeなしのsim専用strict型検査も実施します。
描画はfreezeされた状態を読むだけです。入力は固定ステップ時に処理。種付きxorshift32と入力tick列で再現します。
TypeScript 5.9.3のCompiler APIに依存するため、更新時は依存方向の負例テストも実行してください。

## 操作

ティア・シード・開始属性を指定して「試験開始」。折りたたみ欄で試験用の強化レベルも指定できます。静止標的/接近標的/被弾/致死被弾/150体は専用ボタンで追加します。
追加弾を確実に試す例：追加弾数a=400,b=500、追加弾確率a=b=500。他のレベルは試したい値を指定してください。
敵クリックで優先対象、空白クリックで解除。水/火/雷はボタンまたは1/2/3。撤退後や失敗後も再開始できます。
「再現ログ保存」はテスト入力のJSON書出しであり、ゲーム進行の永続セーブではありません。再現形式はv6で、旧版は結果の混同を防ぐため読み込み対象外です。
初回骨格の検証履歴は [VALIDATION.md](VALIDATION.md) に保持しています。
