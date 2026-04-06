#!/usr/bin/env python3
"""
GitHub Secrets 自動更新スクリプト
~/.env の X認証情報を GitHub Secrets に一括アップロードする

使い方:
  python3 scripts/update_github_secrets.py

必要なもの:
  GitHub Personal Access Token (PAT) — スコープ: repo または secrets
  作成: https://github.com/settings/tokens/new
"""
import os
import sys
import json
import base64
import getpass
import re

try:
    import urllib.request
    import urllib.error
except ImportError:
    pass

try:
    from nacl import encoding, public
    HAS_NACL = True
except ImportError:
    HAS_NACL = False

REPO_OWNER = "svqnmtn76r-lang"
REPO_NAME  = "my-articles"
ENV_PATH   = os.path.expanduser("~/.env")

# ~/.envからシークレット値を読み込む
def load_env_values() -> dict:
    values = {}
    if not os.path.exists(ENV_PATH):
        return values
    with open(ENV_PATH) as f:
        for line in f:
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                key, _, val = line.partition("=")
                values[key.strip()] = val.strip()
    return values

# GitHub API リクエスト
def gh_request(method: str, path: str, token: str, data: dict = None) -> dict:
    url = f"https://api.github.com{path}"
    headers = {
        "Authorization": f"token {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    body = json.dumps(data).encode() if data else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        raise RuntimeError(f"HTTP {e.code}: {raw}")

# libsodium で値を暗号化
def encrypt_secret(public_key_b64: str, secret_value: str) -> str:
    if not HAS_NACL:
        raise RuntimeError("PyNaCl が必要です: pip3 install PyNaCl")
    pk_bytes = base64.b64decode(public_key_b64)
    pk = public.PublicKey(pk_bytes)
    box = public.SealedBox(pk)
    encrypted = box.encrypt(secret_value.encode())
    return base64.b64encode(encrypted).decode()

# リポジトリの公開鍵を取得
def get_repo_public_key(token: str) -> tuple[str, str]:
    data = gh_request("GET", f"/repos/{REPO_OWNER}/{REPO_NAME}/actions/secrets/public-key", token)
    return data["key_id"], data["key"]

# シークレットを1件更新
def put_secret(token: str, key_id: str, public_key: str, secret_name: str, secret_value: str):
    encrypted = encrypt_secret(public_key, secret_value)
    gh_request("PUT", f"/repos/{REPO_OWNER}/{REPO_NAME}/actions/secrets/{secret_name}", token, {
        "encrypted_value": encrypted,
        "key_id": key_id,
    })

def main():
    print("=" * 60)
    print("GitHub Secrets 自動更新スクリプト")
    print(f"リポジトリ: {REPO_OWNER}/{REPO_NAME}")
    print("=" * 60)

    # PyNaCl チェック
    if not HAS_NACL:
        print("\n⚠️  PyNaCl をインストールしてください:")
        print("  pip3 install PyNaCl")
        sys.exit(1)

    # ~/.env から値を読み込む
    env = load_env_values()

    # 更新対象のシークレット（~/.env キー → GitHub Secret名）
    secrets_map = {
        "ANTHROPIC_API_KEY":      "ANTHROPIC_API_KEY",
        "X_OAUTH2_ACCESS_TOKEN":  "X_OAUTH2_ACCESS_TOKEN",
        "X_OAUTH2_REFRESH_TOKEN": "X_OAUTH2_REFRESH_TOKEN",
        "X_CLIENT_ID":            "X_CLIENT_ID",
        "X_CLIENT_SECRET":        "X_CLIENT_SECRET",
    }

    print("\n📋 更新対象のシークレット:")
    for env_key, gh_key in secrets_map.items():
        val = env.get(env_key, "")
        status = f"✅ 設定済み ({len(val)}文字)" if val else "❌ .envに未設定"
        print(f"  {gh_key}: {status}")

    missing = [k for k, v in secrets_map.items() if not env.get(k)]
    if missing:
        print(f"\n⚠️  未設定のキー: {', '.join(missing)}")

    # GitHub PAT を入力
    print("\n🔑 GitHub Personal Access Token を入力してください")
    print("  作成URL: https://github.com/settings/tokens/new")
    print("  必要なスコープ: repo (または secrets:write)")
    gh_token = getpass.getpass("  GitHub PAT: ").strip()

    if not gh_token:
        print("❌ トークンが入力されていません")
        sys.exit(1)

    # 認証確認
    print("\n🔐 GitHub認証確認中...")
    try:
        user = gh_request("GET", "/user", gh_token)
        print(f"  ✅ 認証成功: @{user['login']}")
    except Exception as e:
        print(f"  ❌ 認証失敗: {e}")
        sys.exit(1)

    # 公開鍵取得
    print("\n🔑 リポジトリ公開鍵を取得中...")
    try:
        key_id, public_key = get_repo_public_key(gh_token)
        print(f"  ✅ key_id: {key_id}")
    except Exception as e:
        print(f"  ❌ 公開鍵取得失敗: {e}")
        sys.exit(1)

    # シークレット一括更新
    print("\n📤 GitHub Secrets を更新中...")
    success_count = 0
    for env_key, gh_key in secrets_map.items():
        val = env.get(env_key, "")
        if not val:
            print(f"  ⏭️  {gh_key}: スキップ（.envに未設定）")
            continue
        try:
            put_secret(gh_token, key_id, public_key, gh_key, val)
            print(f"  ✅ {gh_key}: 更新完了")
            success_count += 1
        except Exception as e:
            print(f"  ❌ {gh_key}: 失敗 — {e}")

    # PAT も保存するか確認
    save_pat = input("\n💾 このGitHub PATを~/.envに保存しますか？ (y/N): ").strip().lower()
    if save_pat == "y":
        with open(ENV_PATH) as f:
            content = f.read()
        if "GITHUB_TOKEN" in content:
            content = re.sub(r"^GITHUB_TOKEN=.*$", f"GITHUB_TOKEN={gh_token}", content, flags=re.MULTILINE)
        else:
            content += f"\nGITHUB_TOKEN={gh_token}"
        with open(ENV_PATH, "w") as f:
            f.write(content)
        print("  ✅ GITHUB_TOKEN を ~/.env に保存しました")
        print("  次回以降は自動でGitHub Secretsも更新されます")

    print(f"\n🎉 完了！ {success_count}/{len(secrets_map)} 件のシークレットを更新しました")
    print(f"確認: https://github.com/{REPO_OWNER}/{REPO_NAME}/settings/secrets/actions")


if __name__ == "__main__":
    main()
