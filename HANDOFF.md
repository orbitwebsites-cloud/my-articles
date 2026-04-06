# Medium Autopilot + SNS全自動化 — Claude Code 引き継ぎドキュメント

最終更新: 2026-04-08
担当: Claude Sonnet 4.6

---

## 重要ルール（必ず守ること）

- **コマンドはBashツールで自分で実行する。ユーザーに手動実行を求めない。**
- テストは自分で実行して結果を確認してから報告する。
- GitHubへのpushにはPATが必要（後述）。

---

## システム概要

Hiro（ABN: 64 998 187 645）のコンテンツ自動収益化システム。
Claude APIで記事を生成し、GitHub Pagesを中継してMediumに投稿。
同時にX（Twitter）スレッドを自動投稿、TikTok/YouTubeへのリパーパスも対応。

---

## アーキテクチャ

```
毎日 06:50 Brisbane ─── sync_secrets.py（ローカルcron）
  └─ Xトークン有効性チェック → 期限切れなら自動リフレッシュ
  └─ ~/.env 更新 → GitHub Secrets へ自動プッシュ

毎日 07:00 Brisbane ─── autopilot.yml（GitHub Actions）
  ├─ [1] generate.js
  │     Claude Haiku API → HTML記事 + meta.json + snsHooks生成
  │     → git push → GitHub Pages公開
  ├─ [2] repurpose.js
  │     Xスレッド8ツイート 自動投稿
  │     TikTokキャプション生成 → tiktok_caption.txt
  └─ [3] GitHub Issue作成
        @svqnmtn76r-lang メンション → GitHubメール通知
        Medium手順 + タグ + TikTokキャプション掲載

毎日（手動） ─── sns-affiliate-system/
  └─ python3 main.py medium-repurpose
        TikTok動画投稿 + YouTube Short投稿
```

---

## ディレクトリ構成

```
~/my-articles/                          ← GitHub Actions側（メイン）
├── .github/workflows/autopilot.yml     ← メインワークフロー（6ステップ）
├── scripts/
│   ├── generate.js                     ← Claude API → HTML + meta.json + snsHooks
│   ├── repurpose.js                    ← Xスレッド投稿 + TikTokキャプション生成
│   ├── sync_secrets.py                 ← Xトークン自動更新 + GitHub Secrets同期
│   └── update_github_secrets.py        ← 初回セットアップ用
└── {slug}-{timestamp}.html             ← 生成された記事（GitHub Pages公開）

~/sns-affiliate-system/                 ← ローカル補完側
├── main.py                             ← medium-preview / medium-repurpose コマンド
├── content/
│   ├── medium_bridge.py                ← GitHub Pages記事取得 → SNS変換・投稿
│   └── generator.py                    ← バイラル公式適用済みコンテンツ生成
├── platforms/
│   ├── twitter.py                      ← X投稿（OAuth2 PKCE）
│   ├── tiktok.py                       ← TikTok動画投稿
│   └── youtube.py                      ← YouTube Shorts投稿
└── HANDOFF.md                          ← sns-affiliate-system側の引き継ぎ書
```

---

## アカウント・認証情報

| サービス | アカウント | 保存場所 |
|---|---|---|
| GitHub | `svqnmtn76r-lang` | git credential store |
| Medium | `hiro19820820@gmail.com` | 手動ログイン |
| X (Twitter) | `@HiroYamaAI` (ID: 2037300980627431424) | `~/.env` |
| Anthropic | — | `~/.env` + GitHub Secrets |

### GitHub Repository
- **URL:** `https://github.com/svqnmtn76r-lang/my-articles`
- **Pages URL:** `https://svqnmtn76r-lang.github.io/my-articles/`
- **Branch:** `main`

### GitHub PAT（pushに必要）
- Scope: `repo` + `workflow`
- pushする際は以下の手順：
```bash
git remote set-url origin https://{PAT}@github.com/svqnmtn76r-lang/my-articles.git
git push origin main
git remote set-url origin https://github.com/svqnmtn76r-lang/my-articles.git  # 後片付け
```

### GitHub Secrets（登録済み）
| Secret名 | 用途 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude Haiku API |
| `X_OAUTH2_ACCESS_TOKEN` | X投稿 |
| `X_OAUTH2_REFRESH_TOKEN` | Xトークン自動更新 |
| `X_CLIENT_ID` | X OAuth2 |
| `X_CLIENT_SECRET` | X OAuth2 |

### 環境変数ファイル
`~/.env` に全APIキーを保存。`config.py` または `dotenv` で読み込む。

---

## スケジュール設定

### GitHub Actions cron
- `autopilot.yml` の `cron: '0 21 * * *'` UTC = 07:00 Brisbane
- **注意:** GitHub ActionsのcronはAIが不安定。Claude Codeセッション中はローカルcronが主担当。

### ローカル cron（Claude Code セッション内）
セッション開始時に以下を設定する（`CronCreate` ツール使用）：

**毎日トリガー（07:03 Brisbane）:**
```
CronCreate:
  cron: "3 7 * * *"
  durable: true
  recurring: true
  prompt: "GitHub ActionsのMedium Autopilotワークフローをトリガーしてください。
    Bashで実行: curl -s -X POST
    -H 'Authorization: token {PAT}'
    -H 'Accept: application/vnd.github+json'
    'https://api.github.com/repos/svqnmtn76r-lang/my-articles/actions/workflows/autopilot.yml/dispatches'
    -d '{\"ref\":\"main\"}'
    完了後「Medium Autopilot triggered at 07:03 Brisbane」と出力。"
```

**6日ごと自動再設定（07:05 Brisbane）:**
```
CronCreate:
  cron: "5 7 */6 * *"
  durable: true
  recurring: true
  prompt: "Medium AutopilotのCronジョブを再設定してください。
    既存の毎日トリガーと再設定ジョブを削除し、
    上記2つのCronジョブを再度作成してください。"
```

> CronJobは7日で自動期限切れのため、6日ごとに再設定する構成。

---

## GitHub Actions ワークフロー詳細（autopilot.yml）

| Step | 処理 |
|---|---|
| 1. Checkout | リポジトリ取得 |
| 2. Setup Node.js | Node 20 |
| 3. generate.js | Claude API → HTML記事 + meta.json |
| 4. git push | 記事をGitHub Pagesに公開 |
| 5. repurpose.js | Xスレッド投稿 + TikTokキャプション生成（`continue-on-error: true`） |
| 6. GitHub Issue | `@svqnmtn76r-lang` メンション → Gmailにメール通知 |

---

## generate.js の出力

`meta.json` と GitHub Actions Output に以下を出力：
```json
{
  "title": "記事タイトル",
  "filename": "{slug}-{timestamp}.html",
  "slug": "article-slug",
  "tags": ["Productivity", "Technology", ...],
  "tagsStr": "Productivity, Technology, ...",
  "imageUrl": "https://picsum.photos/id/{id}/1200/630",
  "picsumId": "180",
  "snsHooks": {
    "xHook": "記事本文の最初の意味ある一文（200字以内）",
    "tiktokHook": "Here's what nobody tells you about: {title}",
    "ytShortHook": "Most people get {word} completely wrong.",
    "articleUrl": "https://svqnmtn76r-lang.github.io/my-articles/{filename}"
  }
}
```

---

## repurpose.js のオプション

```bash
node scripts/repurpose.js              # X投稿 + TikTokキャプション生成
node scripts/repurpose.js --preview    # 投稿せず生成結果を表示
node scripts/repurpose.js --x-only     # Xのみ
node scripts/repurpose.js --tiktok-only # TikTokキャプションのみ
```

---

## sns-affiliate-system コマンド

```bash
cd ~/sns-affiliate-system
python3 main.py medium-preview    # 最新記事の変換結果確認（投稿なし）
python3 main.py medium-repurpose  # 記事→TikTok/YouTube投稿
python3 main.py post              # アフィリエイト通常投稿
python3 main.py start             # APScheduler起動（1日4回自動投稿）
```

---

## Xトークン自動更新（sync_secrets.py）

```bash
python3 scripts/sync_secrets.py          # 通常実行（期限切れ時のみ更新）
python3 scripts/sync_secrets.py --force  # 強制リフレッシュ + 全Secret更新
```

cronへの登録（毎日 06:50 Brisbane = 20:50 UTC）：
```
50 20 * * * cd /Users/hirotoshiyamaguchi/my-articles && python3 scripts/sync_secrets.py >> ~/.sync_secrets.log 2>&1
```

---

## 日次運用フロー

```
06:50 sync_secrets.py（ローカルcron）← Xトークン自動更新
07:03 CronCreate → GitHub Actions トリガー
07:03〜 GitHub Actions 実行（約2分）
  → 記事生成 → GitHub Pages公開 → X自動投稿 → Issue通知
07:05以降 Hiro作業（約30秒）
  1. GitHubメール（Issue）を確認
  2. GitHub Pages URLをMediumにインポート
  3. タグ5つをコピペ → Publish
  （TikTok動画は任意で python3 main.py medium-repurpose）
```

---

## Medium パートナープログラム状況

- **現状:** 審査落ち（記事数不足・活動期間不足）
- **再申請条件:** 6記事以上公開 + 3ヶ月活動
- **目標:** 6記事達成 → 再申請

---

## 2026バイラル公式

| プラットフォーム | 公式 |
|---|---|
| X | 8ツイートスレッド / フック4要素 / リプライ=いいねの75倍 |
| TikTok | 最初3秒で検索ワード形式フック / 完視率70%目標 / 15-30秒 or 60-90秒 |
| YouTube | 最初30秒維持率70%+ / CTR 7%+ / Shorts+Longで41%速く成長 |
| Medium | 1200-1800語 / 読了率70%+ / Publication投稿でリーチ10倍 |

---

## BAN対策

| 対策 | 実装場所 |
|---|---|
| 文体ランダマイズ | generate.js（AI特有フレーズ30種類以上を置換） |
| 投稿間隔 | 1日1記事（毎朝07:00） |
| `continue-on-error` | SNS失敗時もワークフロー継続 |
| Xトークン自動更新 | sync_secrets.py（毎日06:50） |

---

## 既知の問題・制約

| 問題 | 詳細 |
|---|---|
| Medium API停止 | 2025年1月以降Integration Token新規発行停止 → 手動インポート継続 |
| TikTok動画 | GitHub Actionsでは動画ファイル生成不可 → ローカルのsns-affiliate-systemで補完 |
| GitHub Actionsのcron遅延 | 不定期にスキップ → Claude Codeのローカルcronで二重化 |
| CronJob 7日制限 | 6日ごとの自動再設定ジョブで対応 |
| 記事トピック重複 | 修正済み（2026-04-08）: 15カテゴリ日付ローテーション + 直近12記事をプロンプトに渡して回避 |

---

## 次の優先タスク

| 優先度 | タスク |
|---|---|
| 高 | Medium 6記事達成 → Partner Program再申請 |
| 高 | TikTok動画投稿の自動化（現在はキャプションのみ） |
| 中 | Google Sheets で記事パフォーマンス自動ログ |
| 中 | YouTube Auto との統合確認 |
| 低 | 投稿間隔のランダム化（BAN対策強化） |
