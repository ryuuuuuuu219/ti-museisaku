#!/usr/bin/env python3
"""反応TD Web版 テストプレイ起動スクリプト。

置き場所: リポジトリ直下（web/ と同じ階層）か、web/ の中。どちらでも動く。
使い方:  py play.py        （または play.bat をダブルクリック）
終了:    Ctrl+C

やること:
  1. web/node_modules が無ければ npm ci を実行する
  2. npm run dev を起動する
  3. サーバーが応答したらブラウザで開く
"""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

HOST = "127.0.0.1"
PORT = 5173
URL = f"http://{HOST}:{PORT}/"
WAIT_SECONDS = 60


def find_web_dir() -> Path:
    here = Path(__file__).resolve().parent
    for candidate in (here / "web", here):
        if (candidate / "package.json").is_file():
            return candidate
    print("web/package.json が見つかりません。")
    print("このファイルはリポジトリ直下（web/ と同じ階層）に置いてください。")
    raise SystemExit(1)


def main() -> int:
    web_dir = find_web_dir()

    npm = shutil.which("npm.cmd") or shutil.which("npm")
    if npm is None:
        print("npm が見つかりません。Node.js をインストールしてから再実行してください。")
        return 1

    if not (web_dir / "node_modules").is_dir():
        print("初回起動のため npm ci を実行します（少し時間がかかります）...")
        result = subprocess.run([npm, "ci"], cwd=web_dir)
        if result.returncode != 0:
            print("npm ci に失敗しました。上のエラーを確認してください。")
            return result.returncode

    print(f"開発サーバーを起動します: {URL}")
    print("終了は Ctrl+C")
    proc = subprocess.Popen(
        [npm, "run", "dev", "--", "--host", HOST, "--port", str(PORT), "--strictPort"],
        cwd=web_dir,
    )

    try:
        deadline = time.time() + WAIT_SECONDS
        opened = False
        while time.time() < deadline:
            if proc.poll() is not None:
                print("サーバーが起動前に終了しました。上のエラーを確認してください。")
                print(f"（ポート {PORT} が使用中の場合は、先に起動中のサーバーを止めてください）")
                return proc.returncode or 1
            try:
                with urllib.request.urlopen(URL, timeout=2) as response:
                    if response.status == 200:
                        webbrowser.open(URL)
                        opened = True
                        break
            except OSError:
                time.sleep(0.5)
        if not opened:
            print(f"{WAIT_SECONDS}秒待っても応答がありません。ブラウザで {URL} を直接開いてみてください。")

        proc.wait()
        return proc.returncode or 0
    except KeyboardInterrupt:
        print("\n終了します...")
        return 0
    finally:
        if proc.poll() is None:
            if os.name == "nt":
                # npm 経由だと子プロセスが残るため、ツリーごと止める
                subprocess.run(
                    ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            else:
                proc.send_signal(signal.SIGTERM)
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
