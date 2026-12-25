# 反応TD Web

フェーズ01の確定範囲を実装中です。開発用の戦闘試験画面で、射撃・対象選択・属性切替・被弾・回復・失敗・再開始を確認できます。フェーズ01全体の完了ではありません。
直近の残件分類は [PHASE01_REMAINING.md](PHASE01_REMAINING.md)。
実装範囲・出典・試験条件・残件は [PHASE01.md](PHASE01.md)。Unity凍結は [UNITY_FREEZE.md](UNITY_FREEZE.md)。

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
スクリーンショットは `web/artifacts/phase01-battle.png`、実行ログは `web/test-results/`、HTMLレポートは `web/playwright-report/`。
これらとnode_modules、distはGit管理対象外。画像はE2Eレポートにも添付します。
今回はChromiumを対象にしています。他ブラウザーの受け入れ済みという意味ではありません。


## 層と決定論

`main → (ui, render, platform) → sim`。外側3層間とsimから外側への依存を禁止。
AST検査は型import/動的import/requireも対象にし、Math.randomとその別名化、外部時計/DOMをsimから排除します。決定論的な計算用Math関数は明示許可。DOM/Nodeなしのsim専用strict型検査も実施します。
描画はfreezeされた状態を読むだけです。入力は固定ステップ時に処理。種付きxorshift32と入力tick列で再現します。
TypeScript 5.9.3のCompiler APIに依存するため、更新時は依存方向の負例テストも実行してください。

## 操作

ティア・シード・開始属性を指定して「試験開始」。静止標的/接近標的/被弾/致死被弾は専用ボタンで追加します。
敵クリックで優先対象、空白クリックで解除。水/火/雷はボタンまたは1/2/3。撤退後や失敗後も再開始できます。
「再現ログ保存」はテスト入力のJSON書出しであり、ゲーム進行の永続セーブではありません。
初回骨格の検証履歴は [VALIDATION.md](VALIDATION.md) に保持しています。
