#!/usr/bin/env python3
"""
X OAuth2 ローカル認証スクリプト
- http://127.0.0.1:8888/callback でコードを受け取る
- トークン交換して ~/.env を自動更新
- GitHub Secrets も更新

使い方: python3 scripts/x_auth.py
"""
import os
import re
import sys
import json
import base64
import webbrowser
import urllib.request
import urllib.parse
import urllib.error
from http.server import HTTPServer, BaseHTTPRequestHandler

ENV_PATH      = os.path.expanduser("~/.env")
REDIRECT_URI  = "http://127.0.0.1:8888/callback"
SCOPE         = "tweet.read tweet.write users.read offline.access"
CODE_VERIFIER = "challenge"
PORT          = 8888

def load_env():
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

def save_env_key(key, value):
    with open(ENV_PATH) as f:
        content = f.read()
    pattern = rf"^{re.escape(key)}=.*$"
    if re.search(pattern, content, flags=re.MULTILINE):
        content = re.sub(pattern, f"{key}={value}", content, flags=re.MULTILINE)
    else:
        content += f"\n{key}={value}"
    with open(ENV_PATH, "w") as f:
        f.write(content)

def exchange_code(code, client_id, client_secret=""):
    body = urllib.parse.urlencode({
        "code":          code,
        "grant_type":    "authorization_code",
        "redirect_uri":  REDIRECT_URI,
        "code_verifier": CODE_VERIFIER,
    })
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    if client_secret:
        # confidential client: Basic Auth
        creds = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
        headers["Authorization"] = f"Basic {creds}"
    else:
        # public client: client_id in body
        body += f"&client_id={urllib.parse.quote(client_id)}"
    req = urllib.request.Request(
        "https://api.x.com/2/oauth2/token",
        data=body.encode(),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read())

received_code = None

class CallbackHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        global received_code
        params = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        code = params.get("code", [None])[0]
        error = params.get("error", [None])[0]

        if error:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(f"<h2>Error: {error}</h2>".encode())
            received_code = "ERROR"
            return

        received_code = code
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write("<h2 style='font-family:monospace;color:green'>OK! Return to terminal</h2>".encode())

    def log_message(self, *args):
        pass  # ログ抑制

def main():
    env = load_env()
    client_id = env.get("X_CLIENT_ID", "")
    if not client_id:
        print("❌ X_CLIENT_ID が ~/.env に未設定")
        sys.exit(1)

    auth_url = (
        "https://twitter.com/i/oauth2/authorize"
        f"?response_type=code"
        f"&client_id={urllib.parse.quote(client_id)}"
        f"&redirect_uri={urllib.parse.quote(REDIRECT_URI)}"
        f"&scope={urllib.parse.quote(SCOPE)}"
        f"&state=my-articles"
        f"&code_challenge={CODE_VERIFIER}"
        f"&code_challenge_method=plain"
    )

    print(f"\n🌐 ブラウザを開いています...")
    print(f"   Client ID: {client_id[:10]}...{client_id[-4:]}")
    print(f"   もし自動で開かない場合は以下のURLをコピーしてください:")
    print(f"\n{auth_url}\n")
    webbrowser.open(auth_url)

    print(f"⏳ 認証待ち (port {PORT})...\n")
    server = HTTPServer(("127.0.0.1", PORT), CallbackHandler)
    server.handle_request()

    if not received_code or received_code == "ERROR":
        print("❌ 認証失敗")
        sys.exit(1)

    print(f"✅ 認証コード取得: {received_code[:10]}...")
    print("🔄 トークン交換中...")

    client_secret = env.get("X_CLIENT_SECRET", "")
    try:
        data = exchange_code(received_code, client_id, client_secret)
    except urllib.error.HTTPError as e:
        print(f"❌ トークン交換失敗: HTTP {e.code} — {e.read().decode()}")
        sys.exit(1)

    if "access_token" not in data:
        print(f"❌ トークン取得失敗: {json.dumps(data, indent=2)}")
        sys.exit(1)

    access_token  = data["access_token"]
    refresh_token = data.get("refresh_token", "")
    scope         = data.get("scope", "")
    expires_in    = data.get("expires_in", "?")

    print(f"\n✅ トークン取得成功!")
    print(f"   Scope: {scope}")
    print(f"   Expires in: {expires_in}s")

    # ~/.env 更新
    save_env_key("X_OAUTH2_ACCESS_TOKEN", access_token)
    if refresh_token:
        save_env_key("X_OAUTH2_REFRESH_TOKEN", refresh_token)
    print(f"✅ ~/.env 更新完了")

    # GitHub Secrets 更新
    gh_token = env.get("GITHUB_TOKEN", "")
    if gh_token:
        try:
            from sync_secrets import update_github_secrets
            secrets = {
                "X_OAUTH2_ACCESS_TOKEN":  access_token,
                "X_OAUTH2_REFRESH_TOKEN": refresh_token,
                "X_CLIENT_ID":            client_id,
            }
            update_github_secrets(gh_token, secrets)
            print("✅ GitHub Secrets 更新完了")
        except Exception as e:
            print(f"⚠️  GitHub Secrets更新スキップ: {e}")
            print("   手動で実行: python3 scripts/sync_secrets.py --force")
    else:
        print("⚠️  GITHUB_TOKEN未設定 → GitHub Secrets更新スキップ")

    print("\n🎉 X認証完了！\n")

if __name__ == "__main__":
    main()
