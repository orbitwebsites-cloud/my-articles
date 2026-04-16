#!/usr/bin/env python3
"""
トークン自動更新 + GitHub Secrets 同期スクリプト
1. X (Twitter) OAuth2 トークンをリフレッシュ
2. ~/.env を更新
3. GitHub Secrets に自動プッシュ

使い方:
  python3 scripts/sync_secrets.py          # 通常実行
  python3 scripts/sync_secrets.py --force  # 期限切れでなくても強制更新

cron 登録例 (毎日 06:50 Brisbane = 20:50 UTC):
  50 20 * * * cd /path/to/my-articles && python3 scripts/sync_secrets.py >> ~/.sync_secrets.log 2>&1
"""
import os
import sys
import re
import json
import base64
import datetime
import urllib.request
import urllib.error

try:
    from nacl import public as nacl_public
    HAS_NACL = True
except ImportError:
    HAS_NACL = False

REPO_OWNER = "svqnmtn76r-lang"
REPO_NAME  = "my-articles"
EXTRA_REPOS = ["autoaffil"]   # X tokens も同期するリポジトリ
ENV_PATH   = os.path.expanduser("~/.env")

# ─── .env 読み書き ─────────────────────────────────────────────────────────────

def load_env() -> dict:
    env = {}
    if not os.path.exists(ENV_PATH):
        return env
    with open(ENV_PATH) as f:
        for line in f:
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                k, _, v = line.partition("=")
                env[k.strip()] = v.strip()
    return env

def save_env_key(key: str, value: str):
    with open(ENV_PATH) as f:
        content = f.read()
    pattern = rf"^{re.escape(key)}=.*$"
    if re.search(pattern, content, flags=re.MULTILINE):
        content = re.sub(pattern, f"{key}={value}", content, flags=re.MULTILINE)
    else:
        content += f"\n{key}={value}"
    with open(ENV_PATH, "w") as f:
        f.write(content)

# ─── X (Twitter) トークンリフレッシュ ─────────────────────────────────────────

def refresh_x_token(env: dict):
    """アクセストークンをリフレッシュ。成功したら新しいトークンを返す"""
    refresh_token = env.get("X_OAUTH2_REFRESH_TOKEN", "")
    client_id     = env.get("X_CLIENT_ID", "")
    client_secret = env.get("X_CLIENT_SECRET", "")
    if not refresh_token or not client_id:
        print("  ⚠️  X_OAUTH2_REFRESH_TOKEN または X_CLIENT_ID が未設定")
        return None

    body    = f"grant_type=refresh_token&refresh_token={refresh_token}"
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    if client_secret:
        # confidential client: Basic Auth
        credentials = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
        headers["Authorization"] = f"Basic {credentials}"
    else:
        # public client: client_id in body
        body += f"&client_id={client_id}"

    req  = urllib.request.Request(
        "https://api.x.com/2/oauth2/token",
        data=body.encode(),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        print(f"  ❌ トークンリフレッシュ失敗: HTTP {e.code} — {e.read().decode()}")
        return None

def check_x_token_valid(token: str) -> bool:
    """アクセストークンが有効かチェック"""
    req = urllib.request.Request(
        "https://api.twitter.com/2/users/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status == 200
    except urllib.error.HTTPError:
        return False

# ─── GitHub Secrets 更新 ───────────────────────────────────────────────────────

def gh_request(method: str, path: str, token: str, data: dict = None) -> dict:
    url  = f"https://api.github.com{path}"
    body = json.dumps(data).encode() if data else None
    req  = urllib.request.Request(
        url, data=body, method=method,
        headers={
            "Authorization": f"token {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {e.read().decode()}")

def encrypt_secret(public_key_b64: str, value: str) -> str:
    pk = nacl_public.PublicKey(base64.b64decode(public_key_b64))
    encrypted = nacl_public.SealedBox(pk).encrypt(value.encode())
    return base64.b64encode(encrypted).decode()

def update_github_secrets(gh_token: str, secrets: dict, repos: list = None):
    """GitHub Secrets を一括更新"""
    if not HAS_NACL:
        print("  ⚠️  PyNaCl 未インストール → GitHub Secrets更新スキップ")
        print("      pip3 install PyNaCl を実行してください")
        return

    if repos is None:
        repos = [REPO_NAME]

    for repo in repos:
        pk_data = gh_request("GET", f"/repos/{REPO_OWNER}/{repo}/actions/secrets/public-key", gh_token)
        key_id, pub_key = pk_data["key_id"], pk_data["key"]

        for name, value in secrets.items():
            if not value:
                continue
            encrypted = encrypt_secret(pub_key, value)
            gh_request("PUT", f"/repos/{REPO_OWNER}/{repo}/actions/secrets/{name}", gh_token, {
                "encrypted_value": encrypted,
                "key_id": key_id,
            })
            print(f"  ✅ {name}: GitHub Secrets更新完了 ({repo})")

# ─── メイン ───────────────────────────────────────────────────────────────────

def main():
    force = "--force" in sys.argv
    ts    = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"\n[{ts}] 🔄 トークン同期開始")

    env = load_env()
    gh_token = env.get("GITHUB_TOKEN", "")

    # ── Step 1: X トークン確認 ──────────────────────────────────────────────
    current_token = env.get("X_OAUTH2_ACCESS_TOKEN", "")
    needs_refresh = force

    if not needs_refresh and current_token:
        print("  🔍 Xトークン有効性チェック中...")
        if not check_x_token_valid(current_token):
            print("  ⚠️  トークン期限切れ → リフレッシュします")
            needs_refresh = True
        else:
            print("  ✅ Xトークンは有効です")

    # ── Step 2: X トークンリフレッシュ ─────────────────────────────────────
    new_tokens = {}
    if needs_refresh or not current_token:
        print("  🔄 Xトークンをリフレッシュ中...")
        result = refresh_x_token(env)
        if result and "access_token" in result:
            new_tokens["X_OAUTH2_ACCESS_TOKEN"]  = result["access_token"]
            if "refresh_token" in result:
                new_tokens["X_OAUTH2_REFRESH_TOKEN"] = result["refresh_token"]

            # ~/.env を更新
            for k, v in new_tokens.items():
                save_env_key(k, v)
                env[k] = v
            print(f"  ✅ Xトークン更新完了 → ~/.env 保存済み")
        else:
            print("  ❌ Xトークンリフレッシュ失敗")

    # ── Step 3: GitHub Secrets 同期 ─────────────────────────────────────────
    if not gh_token:
        print("\n  ⚠️  GITHUB_TOKEN が ~/.env に未設定")
        print("  初回セットアップ: python3 scripts/update_github_secrets.py")
        print("  ※ PAT入力後に ~/.env へ自動保存されます")
        if new_tokens:
            print("\n  ℹ️  新しいXトークンを手動でGitHub Secretsに更新してください")
        return

    secrets_to_sync = {}
    # 新しく取得したトークンのみ更新（変更なしのものは不要）
    if new_tokens:
        secrets_to_sync.update(new_tokens)
    elif force:
        # --force の場合は全件同期
        secrets_to_sync = {
            "ANTHROPIC_API_KEY":      env.get("ANTHROPIC_API_KEY", ""),
            "X_OAUTH2_ACCESS_TOKEN":  env.get("X_OAUTH2_ACCESS_TOKEN", ""),
            "X_OAUTH2_REFRESH_TOKEN": env.get("X_OAUTH2_REFRESH_TOKEN", ""),
            "X_CLIENT_ID":            env.get("X_CLIENT_ID", ""),
            "X_CLIENT_SECRET":        env.get("X_CLIENT_SECRET", ""),
        }

    if secrets_to_sync:
        print("\n  📤 GitHub Secrets を同期中...")
        try:
            all_repos = [REPO_NAME] + EXTRA_REPOS
            update_github_secrets(gh_token, secrets_to_sync, repos=all_repos)
        except Exception as e:
            print(f"  ❌ GitHub Secrets同期エラー: {e}")
    else:
        print("\n  ℹ️  GitHub Secrets の同期対象なし（変更なし）")

    print(f"  🎉 同期完了\n")


if __name__ == "__main__":
    main()
