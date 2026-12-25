export interface Shell { readonly canvas: HTMLCanvasElement; dispose(): void }

export function mountShell(root: HTMLElement): Shell {
  root.innerHTML = `
    <main class="shell">
      <header class="topbar">
        <div class="identity"><span class="mark" aria-hidden="true">反</span><div><p class="eyebrow">REACTION TOWER DEFENSE</p><h1>反応TD</h1></div></div>
        <span class="badge"><i aria-hidden="true"></i> Webプレビュー</span>
      </header>
      <section class="workspace" aria-labelledby="field-title">
        <div class="section-heading"><div><p class="eyebrow">01 / FIELD</p><h2 id="field-title">空の戦場</h2></div><p class="hint">中央タワー · 待機中</p></div>
        <div class="field"><canvas aria-label="背景と中央タワーを描画した戦場">Canvas 2Dに対応したブラウザーが必要です。</canvas><div class="field-label" aria-hidden="true"><span class="dot"></span> FIELD PREVIEW</div></div>
        <footer class="field-footer"><span>ゲーム開始前のプレビュー</span><span>射撃・敵・ウェーブは未実装</span></footer>
      </section>
      <footer class="page-footer"><span>反応TD / Web</span><span>準備段階</span></footer>
    </main>`;
  const canvas = root.querySelector('canvas');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing canvas');
  return { canvas, dispose: () => root.replaceChildren() };
}
