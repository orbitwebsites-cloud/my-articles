#!/usr/bin/env node
/**
 * SNS Repurpose Script
 * Medium記事をX(Twitter)スレッド・TikTokキャプションに自動変換して投稿する
 *
 * 依存: ANTHROPIC_API_KEY, X_OAUTH2_ACCESS_TOKEN, X_CLIENT_ID, X_CLIENT_SECRET,
 *       X_OAUTH2_REFRESH_TOKEN, TIKTOK_ACCESS_TOKEN
 *
 * 使用方法:
 *   node scripts/repurpose.js              (meta.jsonから自動取得)
 *   node scripts/repurpose.js --preview    (投稿せず生成結果を表示)
 *   node scripts/repurpose.js --x-only     (Xのみ投稿)
 *   node scripts/repurpose.js --tiktok-only (TikTokのみ投稿)
 */
'use strict';

const fs   = require('fs');
const path = require('path');

const ARGS        = process.argv.slice(2);
const IS_PREVIEW  = ARGS.includes('--preview');
const X_ONLY      = ARGS.includes('--x-only');
const TIKTOK_ONLY = ARGS.includes('--tiktok-only');
const POST_X      = !TIKTOK_ONLY;
const POST_TIKTOK = !X_ONLY;

// ─── 2026 バイラル公式 ────────────────────────────────────────────────────────

const X_THREAD_SYSTEM = `You are a world-class Twitter/X thread writer. Your threads regularly go viral.

2026 VIRAL THREAD FORMULA:
Tweet 1 (HOOK): Bold claim + tension + unexpected angle + credibility signal. End with "🧵"
Tweet 2 (PROBLEM): Agitate the pain point readers already feel
Tweets 3-6 (INSIGHTS): One idea per tweet. Under 220 chars each. End each with a cliffhanger.
Tweet 7 (SUMMARY): The single most important takeaway
Tweet 8 (CTA): "Save this" first, then follow ask. Add article link last.

RULES:
- First tweet must stop the scroll in under 2 seconds
- Use specific numbers and data points
- English only, conversational and authentic
- Max 250 characters per tweet
- Hashtags: 1-2 max, only in tweet 7 or 8
- Add "🧵" to tweet 1, numbering (2/8, 3/8...) to tweets 2-8
- Never sound like an ad

Return ONLY valid JSON: {"tweets": ["tweet1", "tweet2", ..., "tweet8"]}`;

const TIKTOK_SYSTEM = `You are a viral TikTok creator. Your videos hit 1M+ views.

2026 TIKTOK FORMULA (target: 70%+ completion rate):
- HOOK (0-3s): Search-query format. "Here's why X doesn't work..." or bold claim.
- PROBLEM (3-10s): Pain they already feel. No intro, straight to it.
- INSIGHT (10-25s): The surprising/contrarian angle. One specific idea.
- PROOF (25-35s): One stat, example, or result.
- CTA (35-40s): "Follow for more" + "comment YES if this helped"

AVOID: 40-55 second videos (dead zone), salesy language, misleading hooks.
TONE: Authentic, excited friend sharing a secret — never corporate.
LANGUAGE: English only.

Return ONLY valid JSON:
{
  "hook": "scroll-stopping 3-second opener as a search query",
  "problem": "relatable pain point (1-2 short sentences)",
  "insight": "the surprising angle from the article (2-3 sentences)",
  "proof": "one specific stat or result",
  "cta": "engagement + follow ask",
  "caption": "full TikTok caption with hashtags (under 200 chars)",
  "hashtags": "#LearnOnTikTok #DidYouKnow #fyp #foryou #education"
}`;

// ─── LLM API 呼び出し (Anthropic優先 / OpenAIフォールバック) ──────────────────

async function callLLM(systemPrompt, userPrompt, maxTokens = 1200) {
  // GitHub Actions: ANTHROPIC_API_KEY → Claude Haiku
  if (process.env.ANTHROPIC_API_KEY) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key':         process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type':      'application/json',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: maxTokens,
        system:     systemPrompt,
        messages:   [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) { const e = await res.text(); throw new Error(`Claude API ${res.status}: ${e}`); }
    const data = await res.json();
    return (data.content && data.content[0] && data.content[0].text) || '';
  }

  // ローカル: OPENAI_API_KEY → GPT-4o-mini
  if (process.env.OPENAI_API_KEY) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify({
        model:       'gpt-4o-mini',
        max_tokens:  maxTokens,
        messages:    [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userPrompt   },
        ],
      }),
    });
    if (!res.ok) { const e = await res.text(); throw new Error(`OpenAI API ${res.status}: ${e}`); }
    const data = await res.json();
    return data.choices[0].message.content || '';
  }

  throw new Error('APIキーが未設定です。ANTHROPIC_API_KEY または OPENAI_API_KEY を設定してください');
}

// ─── X (Twitter) スレッド投稿 ─────────────────────────────────────────────────

async function refreshXToken() {
  const clientId     = process.env.X_CLIENT_ID     || '';
  const clientSecret = process.env.X_CLIENT_SECRET || '';
  const headers      = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (clientSecret) {
    headers['Authorization'] = 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  }
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers,
    body: new URLSearchParams({
      grant_type:    'refresh_token',
      ...(clientSecret ? {} : { client_id: clientId }),
      refresh_token: process.env.X_OAUTH2_REFRESH_TOKEN || '',
    }),
  });
  const data = await res.json();
  if (data.access_token) {
    process.env.X_OAUTH2_ACCESS_TOKEN  = data.access_token;
    if (data.refresh_token) process.env.X_OAUTH2_REFRESH_TOKEN = data.refresh_token;
    console.log('  ✓ X token refreshed');
    return data.access_token;
  }
  throw new Error(`Token refresh failed: ${JSON.stringify(data)}`);
}

async function postTweet(text, replyToId = null) {
  const token = process.env.X_OAUTH2_ACCESS_TOKEN;
  if (!token) throw new Error('X_OAUTH2_ACCESS_TOKEN is not set');

  const payload = { text };
  if (replyToId) payload.reply = { in_reply_to_tweet_id: replyToId };

  let res = await fetch('https://api.twitter.com/2/tweets', {
    method:  'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  });

  // 401 → トークン更新してリトライ
  if (res.status === 401) {
    const newToken = await refreshXToken();
    res = await fetch('https://api.twitter.com/2/tweets', {
      method:  'POST',
      headers: { 'Authorization': `Bearer ${newToken}`, 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
    });
  }

  const data = await res.json();
  if (data.data && data.data.id) return data.data.id;
  throw new Error(`Tweet failed: ${JSON.stringify(data)}`);
}

async function postXThread(tweets) {
  console.log(`\n🐦 Xスレッド投稿中 (${tweets.length}ツイート)...`);
  let replyToId = null;
  const postedIds = [];

  for (let i = 0; i < tweets.length; i++) {
    try {
      const id = await postTweet(tweets[i], replyToId);
      postedIds.push(id);
      replyToId = id;
      console.log(`  ✓ ツイート ${i+1}/${tweets.length}`);
      await sleep(2000);
    } catch (e) {
      console.error(`  ✗ ツイート ${i+1} 失敗: ${e.message}`);
      return { success: false, postedIds };
    }
  }

  return { success: true, postedIds };
}

// ─── TikTok 投稿 ──────────────────────────────────────────────────────────────

async function postTikTokText(caption) {
  const token = process.env.TIKTOK_ACCESS_TOKEN;
  if (!token) {
    console.log('  ⚠️ TIKTOK_ACCESS_TOKEN 未設定 → スキップ');
    return { success: false, reason: 'no_token' };
  }

  // TikTok Direct Post API (テキスト投稿)
  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/content/init/', {
    method:  'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      post_info: {
        title:         caption.substring(0, 150),
        privacy_level: 'PUBLIC_TO_EVERYONE',
        disable_duet:  false,
        disable_stitch: false,
        disable_comment: false,
      },
      source_info: { source: 'PULL_FROM_URL', video_url: '' },
    }),
  });

  const data = await res.json();
  if (data.error && data.error.code !== 'ok') {
    console.log(`  ⚠️ TikTok投稿スキップ (動画URLなし — キャプションのみ生成)`);
    return { success: false, caption, reason: 'no_video_url' };
  }
  return { success: true, data };
}

// ─── コンテンツ生成 ───────────────────────────────────────────────────────────

async function generateXThread(title, bodySnippet, articleUrl) {
  const userPrompt = `Convert this Medium article into a viral 8-tweet X thread:

TITLE: ${title}

ARTICLE SNIPPET:
${bodySnippet.substring(0, 1500)}

ARTICLE URL: ${articleUrl}

Generate exactly 8 tweets. Include the article URL in tweet 8. English only.`;

  const raw = await callLLM(X_THREAD_SYSTEM, userPrompt, 1200);

  // JSONを抽出
  const match = raw.match(/\{[\s\S]*"tweets"[\s\S]*\}/);
  if (!match) throw new Error(`Unexpected Claude response: ${raw.substring(0, 200)}`);

  const data = JSON.parse(match[0]);
  if (!Array.isArray(data.tweets) || data.tweets.length < 3) {
    throw new Error('Invalid tweets array from Claude');
  }
  return data.tweets;
}

async function generateTikTokScript(title, bodySnippet) {
  const userPrompt = `Create a 40-second TikTok script from this Medium article:

TITLE: ${title}

ARTICLE SNIPPET:
${bodySnippet.substring(0, 1200)}

Extract the most surprising/contrarian insight. English only.`;

  const raw = await callLLM(TIKTOK_SYSTEM, userPrompt, 700);

  const match = raw.match(/\{[\s\S]*"hook"[\s\S]*\}/);
  if (!match) throw new Error(`Unexpected Claude response: ${raw.substring(0, 200)}`);

  return JSON.parse(match[0]);
}

// ─── HTML から本文テキストを抽出 ──────────────────────────────────────────────

function extractTextFromHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 2000);
}

// ─── ユーティリティ ───────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── メイン ───────────────────────────────────────────────────────────────────

async function main() {
  // meta.json を読み込む
  const metaPath = path.join(process.cwd(), 'meta.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error('meta.json が見つかりません。generate.js を先に実行してください');
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const { title, filename, snsHooks } = meta;
  const articleUrl = snsHooks?.articleUrl || `https://svqnmtn76r-lang.github.io/my-articles/${filename}`;

  console.log(`\n📰 SNS変換開始: "${title}"`);
  console.log(`🔗 記事URL: ${articleUrl}`);

  // 記事HTMLから本文抽出
  const htmlPath = path.join(process.cwd(), filename);
  let bodyText = snsHooks?.xHook || title;
  if (fs.existsSync(htmlPath)) {
    bodyText = extractTextFromHtml(fs.readFileSync(htmlPath, 'utf8'));
  }

  // ── X スレッド生成 ─────────────────────────────────────────────────────
  let tweets = [];
  if (POST_X) {
    console.log('\n🤖 Xスレッドを生成中...');
    try {
      tweets = await generateXThread(title, bodyText, articleUrl);
      console.log(`✅ ${tweets.length}ツイート生成完了`);
      tweets.forEach((t, i) => console.log(`  [${i+1}] ${t.substring(0, 80)}...`));
    } catch (e) {
      console.error(`❌ Xスレッド生成失敗: ${e.message}`);
    }
  }

  // ── TikTok スクリプト生成 ──────────────────────────────────────────────
  let tiktokScript = null;
  if (POST_TIKTOK) {
    console.log('\n🤖 TikTokスクリプトを生成中...');
    try {
      tiktokScript = await generateTikTokScript(title, bodyText);
      console.log(`✅ TikTokスクリプト生成完了`);
      console.log(`  フック: ${tiktokScript.hook}`);
      console.log(`  キャプション: ${tiktokScript.caption || '(生成済み)'}`);
    } catch (e) {
      console.error(`❌ TikTokスクリプト生成失敗: ${e.message}`);
    }
  }

  // プレビューモードなら投稿せず終了
  if (IS_PREVIEW) {
    console.log('\n✅ プレビュー完了（--preview モードのため投稿なし）');
    return;
  }

  // ── X スレッド投稿 ─────────────────────────────────────────────────────
  if (POST_X && tweets.length > 0) {
    const xResult = await postXThread(tweets);
    if (xResult.success) {
      console.log(`✅ Xスレッド投稿完了 (${xResult.postedIds.length}ツイート)`);
    }
  }

  // ── TikTok 投稿（キャプションのみ / 動画なし） ─────────────────────────
  if (POST_TIKTOK && tiktokScript) {
    console.log('\n🎵 TikTokキャプション生成完了:');
    const caption = tiktokScript.caption || `${tiktokScript.hook}\n\n${tiktokScript.hashtags}`;
    console.log(caption);
    console.log('  ⚠️ TikTok動画投稿にはローカル動画ファイルが必要です（GitHub Actions非対応）');
    console.log('  → sns-affiliate-system で python3 main.py medium-repurpose を実行してください');

    // キャプションをファイルに書き出し（Issue通知で使用）
    fs.writeFileSync(
      path.join(process.cwd(), 'tiktok_caption.txt'),
      caption, 'utf8'
    );
  }

  console.log('\n🎉 SNS変換・投稿完了');
}

main().catch(err => {
  console.error(`❌ エラー: ${err.message}`);
  process.exit(1);
});
