# 反応TD Web

フェーズ09の接続範囲（全強化・時間制御・正式UI）まで実装しました。通常（ウェーブ）モードと開発用の戦闘試験モード、戦闘→精算→装備・売却・強化→保存→再起動→再出撃、全10武器の発動、メチルオレンジ・ヘム・ポリエチレン・RNA・フラーレン6種・DNA・Unknownの分子ノード戦闘、一時停止・等速・強化倍速の時間操作を確認できます。未実装エリートは白金（T7）のみで、正式配布や後続コンテンツの受け入れは別です。
実装範囲・出典・残件は [PHASE09.md](PHASE09.md)。フェーズ08は [PHASE08.md](PHASE08.md)。フェーズ07は [PHASE07.md](PHASE07.md)。フェーズ06は [PHASE06.md](PHASE06.md)。フェーズ05は [PHASE05.md](PHASE05.md)。フェーズ04は [PHASE04.md](PHASE04.md)。フェーズ03は [PHASE03.md](PHASE03.md)。フェーズ02は [PHASE02.md](PHASE02.md)、エフェクト・HUDの前倒し実装は [EFFECTS_HUD.md](EFFECTS_HUD.md)。フェーズ01の記録は [PHASE01.md](PHASE01.md) と [PHASE01_REMAINING.md](PHASE01_REMAINING.md)。Unity凍結は [UNITY_FREEZE.md](UNITY_FREEZE.md)。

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
スクリーンショットは `web/artifacts/phase01-battle.png`、`web/artifacts/phase02-wave.png`、`web/artifacts/phase03-weapons.png`、`web/artifacts/phase04-profile.png`、`web/artifacts/phase05-weapons.png`、`web/artifacts/phase06-bosses.png`、`web/artifacts/phase07-bosses.png`、`web/artifacts/phase08-bosses.png`、`web/artifacts/phase09-ui.png` など、実行ログは `web/test-results/`、HTMLレポートは `web/playwright-report/`。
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
敵クリックで優先対象、空白クリックで解除。水/火/雷はボタンまたは1/2/3。時間操作は一時停止・等速・強化倍速ボタン（強化倍速はQoL強化の倍率）。撤退後や失敗後も再開始できます。
「再現ログ保存」はテスト入力のJSON書出しであり、ゲーム進行の永続セーブではありません。再現形式はv20で、旧版は結果の混同を防ぐため読み込み対象外です。通常モードでは時間操作の並びの「W+10（デバッグ）」でウェーブを10進められます（途中ウェーブの報酬・ボス出現なし）。表示は半径方向の平方根写像（射程内は線形、射程外は平方根）で、射程の3倍を半径とする円が戦場中央に見えます（ガイド円は射程・×2・×3）。円形AoE判定は写像後の座標で円として判定し、射程外では半径方向に約2倍へ伸びます（射程外攻撃ボーナス）。UIは左列にHUD、中央に戦場、右列に超兵器・属性変更・時間操作と管理パネルを配置します。戦闘試験モードの戦闘中は、右列「開発用の試験条件」内の超兵器試験パネルで、任意の超兵器エントリ（8種10エントリ）を乱数プリセット（弱い個体／中央／強い個体／ランダム）で生成してスロットへ装備したり、CDリセット・連接確率100%・ベースショットOFFを切り替えたりできます（試験用インスタンスは所持品・保存データに残りません）。
初回骨格の検証履歴は [VALIDATION.md](VALIDATION.md) に保持しています。

## 超兵器性能見直し（2026-12-29）

属性置換・統一⇔加速とブラックホールを削除し、8種10エントリになった。
威力だけ性能ポイントPで決まる（ダメージ倍率式は現行の形のまま指数部分
P/40、デュプリケーター／イージスビットはビット数=max(1, floor(P/15))で
等倍）。回転・規模・数はドロップ時に抽選して個体に固定され、P・ティアに
よらない（CD20〜45秒一様、連接確率30〜100%一様、規模・数は兵器ごとの
範囲で対項目も独立抽選）。4シェア分配は廃止。ドロップ重みは削除2種分を
消して再正規化（T6は8種均等12.5%、分割エントリ各6.25%）。売却価格は
P基準のまま。セーブ形式はv2になり、旧v1セーブは移行せず初期化する。
再現ログはv20。所持一覧とスロット表示には個体の実値
（CD・連接確率・規模・数、威力倍率／ビット数）を表示する。
