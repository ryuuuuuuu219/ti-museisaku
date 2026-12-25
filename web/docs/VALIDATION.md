# Web骨格の検証記録 — フェーズ01の準備

実施日：2026-12-25（Asia/Tokyo）

## 結果

- `npm run check`：成功。依存方向検査、strict型検査（アプリとsim）、Vitest 2ファイル・17テスト成功。
- `npm run test:e2e`：成功。本番ビルドとpreviewサーバーを使い、Chromium 1テスト成功。
- E2Eではページ起動、Canvasの背景・タワーのピクセル、tick進行、390px幅の表示と横溢れなし、ページエラーなしを確認。
- `web/artifacts/battlefield.png` を取得し、背景と中央タワーの表示を目視確認。画像は生成物としてGit管理外。
- `git diff --check`：成功。
- 仕様メモとUnityの追跡ファイル137件：作業開始時のSHA-256と一致。変更なし。

実行環境：Node 24.14.0、npm 11.9.0、TypeScript 5.9.3、Vite 8.4.6、Vitest 5.1.2、Playwright 1.66.1。
ゲーム機能、Unity Play Mode、Chromium以外のブラウザーは今回の検証対象外。

## 未決定・質問

固定タイムステップはユーザー回答の60Hzで解決。骨格完成を妨げる質問は残っていません。
実ゲームの入力バインド、保存形式、対応端末等は未実装のままです。未決定のゲーム値は補完していません。
資料間の食い違いと参照方針は [README.md](README.md)、凍結基準コミットは [UNITY_FREEZE.md](UNITY_FREEZE.md) に記録しています。

## 変更ファイル一覧

- `.gitignore`
- `web/docs/README.md`
- `web/docs/UNITY_FREEZE.md`
- `web/docs/VALIDATION.md`
- `web/e2e/shell.spec.ts`
- `web/index.html`
- `web/package-lock.json`
- `web/package.json`
- `web/playwright.config.ts`
- `web/scripts/check-architecture.mjs`
- `web/src/main.ts`
- `web/src/platform/clock.ts`
- `web/src/platform/input.ts`
- `web/src/platform/storage.ts`
- `web/src/render/canvas.ts`
- `web/src/sim/input.ts`
- `web/src/sim/random.ts`
- `web/src/sim/step.ts`
- `web/src/style.css`
- `web/src/ui/overlay.ts`
- `web/tests/architecture.test.ts`
- `web/tests/sim.test.ts`
- `web/tsconfig.json`
- `web/tsconfig.sim.json`
- `web/vite.config.ts`
- `web/vitest.config.ts`
