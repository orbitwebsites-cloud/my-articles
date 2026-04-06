#!/usr/bin/env node
'use strict';

const fs   = require('fs');
const path = require('path');

async function main() {
  // ─── 1. API Key check ───────────────────────────────────────────────────
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY secret is not set');

  // ─── 1b. Collect recent article titles to avoid repetition ──────────────
  const recentTitles = [];
  try {
    const htmlFiles = fs.readdirSync(process.cwd())
      .filter(f => f.endsWith('.html') && !['callback.html','privacy.html','tos.html'].includes(f))
      .sort()
      .slice(-12); // last 12 articles
    for (const f of htmlFiles) {
      const slug = f.replace(/-\d+\.html$/, '').replace(/-/g, ' ');
      recentTitles.push(slug);
    }
  } catch (_) {}

  // Topic categories to rotate through for variety
  const TOPIC_CATEGORIES = [
    'remote work and work-life balance',
    'personal finance and investing',
    'mental health and burnout prevention',
    'leadership and management',
    'learning new skills quickly',
    'building side income streams',
    'sleep science and performance',
    'social media and digital habits',
    'relationships and communication',
    'health and fitness habits',
    'creativity and problem solving',
    'AI tools and practical applications',
    'career transitions and job hunting',
    'minimalism and simplicity',
    'decision making and thinking clearly',
  ];

  // Pick a category based on day of year for rotation
  const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);
  const category = TOPIC_CATEGORIES[dayOfYear % TOPIC_CATEGORIES.length];

  const avoidSection = recentTitles.length > 0
    ? `\n\nDO NOT write about these recently covered topics (pick something clearly different):\n${recentTitles.map(t => `- ${t}`).join('\n')}`
    : '';

  // ─── 2. Call Claude API ─────────────────────────────────────────────────
  console.log(`Calling Claude API (category: ${category})...`);
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key':         apiKey,
      'anthropic-version': '2023-06-01',
      'content-type':      'application/json'
    },
    body: JSON.stringify({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 900,
      system:     'You are a concise Medium writer. Write engaging, human-sounding articles. Avoid AI buzzwords. Vary your angle — use personal stories, counterintuitive insights, and concrete examples.',
      messages: [{
        role:    'user',
        content: `Write a Medium article focused on: ${category}. The article should be practical, specific, and offer a fresh take that readers haven't heard before. Aim for 600-800 words. Start the response with "TITLE: " followed by the article title, then write the article body in Markdown.${avoidSection}`
      }]
    })
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Claude API ${res.status}: ${err}`);
  }

  const data = await res.json();
  const raw  = (data.content && data.content[0] && data.content[0].text) || '';
  if (!raw) throw new Error('Claude API returned empty content');
  console.log('Claude response received.');

  // ─── 3. Title / Body separation ─────────────────────────────────────────
  const lines     = raw.split('\n');
  const titleLine = lines.find(l => l.startsWith('TITLE:'))
                 || lines.find(l => l.trim().length > 0)
                 || '';
  const title = titleLine.replace(/^TITLE:\s*/i, '').trim();
  const body  = lines.filter(l => !l.startsWith('TITLE:')).join('\n').trim();
  if (!title) throw new Error('Could not extract title from Claude response');
  console.log(`Title: ${title}`);

  // ─── 4. Humanizer ───────────────────────────────────────────────────────
  let humanized = body;
  const replacements = [
    [/\bIn conclusion,?/gi,           'To wrap things up,'],
    [/\bIn summary,?/gi,              'All in all,'],
    [/\bTo summarize,?/gi,            'In short,'],
    [/\bFurthermore,?/gi,             'On top of that,'],
    [/\bMoreover,?/gi,                "What's more,"],
    [/\bAdditionally,?/gi,            'Also,'],
    [/\bConsequently,?/gi,            'As a result,'],
    [/\bIt is worth noting that/gi,   'Worth mentioning:'],
    [/\bIt's worth noting that/gi,    'Worth mentioning:'],
    [/\bIt is important to/gi,        'Make sure to'],
    [/\bIt's important to/gi,         'Make sure to'],
    [/\bIt is essential to/gi,        'You need to'],
    [/\bIt's essential to/gi,         'You need to'],
    [/\bAs we navigate/gi,            'As we deal with'],
    [/\bNavigating the/gi,            'Dealing with the'],
    [/\bIn today's (world|landscape|era|digital age)/gi, 'These days,'],
    [/\bIn the (modern|current|contemporary) (world|era|landscape)/gi, 'Today,'],
    [/\bLeverage\b/g,                 'Use'],
    [/\bLeveraging\b/g,               'Using'],
    [/\bUtilize\b/g,                  'Use'],
    [/\bUtilizing\b/g,                'Using'],
    [/\bDelve into\b/gi,              'Explore'],
    [/\bUnlock(ing)?\b/gi,            'Open up'],
    [/\bGame-changer\b/gi,            'big shift'],
    [/\bGame changer\b/gi,            'big shift'],
    [/\bGroundbreaking\b/gi,          'New'],
    [/\bRevolutionize\b/gi,           'Change'],
    [/\bRevolutionizing\b/gi,         'Changing'],
    [/\bTransformative\b/gi,          'Powerful'],
    [/\bEmpowers?\b/gi,               'helps'],
    [/\bRobust\b/gi,                  'Solid'],
    [/\bSeamless(ly)?\b/gi,           'smooth'],
    [/\bHarness(ing)?\b/gi,           'tap into'],
    [/\bTailored\b/gi,                'Customized'],
    [/\bFoster(ing)?\b/gi,            'Build'],
    [/\bEnhance\b/gi,                 'Improve'],
    [/\bEnhancing\b/gi,               'Improving'],
  ];
  for (const [from, to] of replacements) humanized = humanized.replace(from, to);

  // ─── 5. Tag generation (title + body) ───────────────────────────────────
  const combined = (title + ' ' + body).toLowerCase();
  const tags = [];
  if (combined.match(/\bai\b|artificial intelligence|machine learning|chatgpt|llm|automation/))     tags.push('Artificial Intelligence');
  if (combined.match(/career|job|work week|workweek|hiring|employ|profession|workplace|office|audit/)) tags.push('Career Advice');
  if (combined.match(/future|2025|2026|revolution|trend|next|emerging|transform/))                  tags.push('Future Of Work');
  if (combined.match(/productiv|focus|habit|routine|efficiency|time management|4.day|four.day/))    tags.push('Productivity');
  if (combined.match(/tech|software|coding|programming|developer|digital|app|platform/))            tags.push('Technology');
  if (combined.match(/startup|business|entrepreneur|company|corporate|enterprise|strategy/))        tags.push('Entrepreneurship');
  if (combined.match(/money|income|salary|revenue|earn|invest|wealth|financial|passive/))           tags.push('Finance');
  if (combined.match(/health|mental|stress|wellbeing|wellness|burnout|balance|mindful|sleep|rest|recover/)) tags.push('Mental Health');
  if (combined.match(/leader|manage|team|remote|hybrid|culture|organization/))                      tags.push('Leadership');
  if (combined.match(/learn|skill|growth|improve|develop|education|course|master|creativit|problem.solv/)) tags.push('Self Improvement');
  if (combined.match(/relationship|communicat|social|connect|friend|partner|network|dating/))       tags.push('Relationships');
  if (combined.match(/minimali|simple|simplif|declutter|less is more|essentiali/))                  tags.push('Minimalism');
  const fallbacks = ['Technology','Productivity','Self Improvement','Leadership','Innovation','Future Of Work','Career Advice'];
  for (const f of fallbacks) {
    if (tags.length >= 5) break;
    if (!tags.includes(f)) tags.push(f);
  }

  // ─── 6. Image (picsum.photos) ────────────────────────────────────────────
  const t = title.toLowerCase();
  let picsumId;
  if      (t.match(/audit|checklist|assess/))             picsumId = '1074';
  else if (t.match(/4.day|four.day|work week/))           picsumId = '375';
  else if (t.match(/\bai\b|artificial intelligence/))     picsumId = '180';
  else if (t.match(/career|job|hiring/))                  picsumId = '342';
  else if (t.match(/startup|entrepreneur/))               picsumId = '325';
  else if (t.match(/productiv|efficiency/))               picsumId = '1055';
  else if (t.match(/future|revolution|transform/))        picsumId = '0';
  else if (t.match(/money|income|revenue|earn/))          picsumId = '210';
  else if (t.match(/health|mental|wellbeing|burnout/))    picsumId = '593';
  else if (t.match(/learn|skill|education/))              picsumId = '256';
  else if (t.match(/remote|hybrid/))                      picsumId = '365';
  else if (t.match(/leader|manage|team/))                 picsumId = '433';
  else if (t.match(/sleep|rest|recover/))                 picsumId = '274';
  else if (t.match(/relationship|communicat|dating/))     picsumId = '453';
  else if (t.match(/social media|digital habit/))         picsumId = '96';
  else if (t.match(/creat|design|art|innovat/))           picsumId = '175';
  else if (t.match(/minimal|simple|declutter/))           picsumId = '236';
  else if (t.match(/decision|think|logic|reason/))        picsumId = '404';
  else if (t.match(/side.income|freelanc|consult/))       picsumId = '259';
  else picsumId = String((title.length * 7 + 100) % 900 + 1);

  const imageUrl = `https://picsum.photos/id/${picsumId}/1200/630`;

  // ─── 7. Markdown → HTML ──────────────────────────────────────────────────
  function inline(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g,     '<em>$1</em>')
      .replace(/`(.+?)`/g,       '<code>$1</code>');
  }

  function toHtml(md) {
    let result = '';
    let paragraphLines = [];
    let inList = false;

    function flushParagraph() {
      if (paragraphLines.length > 0) {
        result += '<p>' + paragraphLines.join(' ') + '</p>\n';
        paragraphLines = [];
      }
    }

    for (const line of md.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (inList) { result += '</ul>\n'; inList = false; }
        flushParagraph();
        continue;
      }
      if (trimmed.match(/^### /)) {
        if (inList) { result += '</ul>\n'; inList = false; }
        flushParagraph();
        result += `<h3>${inline(trimmed.replace(/^###\s+/, ''))}</h3>\n`;
      } else if (trimmed.match(/^## /)) {
        if (inList) { result += '</ul>\n'; inList = false; }
        flushParagraph();
        result += `<h2>${inline(trimmed.replace(/^##\s+/, ''))}</h2>\n`;
      } else if (trimmed.match(/^# /)) {
        if (inList) { result += '</ul>\n'; inList = false; }
        flushParagraph();
        // skip h1 — already in <h1> tag
      } else if (trimmed.match(/^[-*] /)) {
        flushParagraph();
        if (!inList) { result += '<ul>\n'; inList = true; }
        result += `<li>${inline(trimmed.replace(/^[-*]\s+/, ''))}</li>\n`;
      } else if (trimmed.match(/^\d+\. /)) {
        flushParagraph();
        if (!inList) { result += '<ol>\n'; inList = true; }
        result += `<li>${inline(trimmed.replace(/^\d+\.\s+/, ''))}</li>\n`;
      } else {
        if (inList) { result += '</ul>\n'; inList = false; }
        paragraphLines.push(inline(trimmed));
      }
    }
    if (inList) result += '</ul>\n';
    flushParagraph();
    return result;
  }

  // ─── 8. Slug / filename ──────────────────────────────────────────────────
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 60) || 'article';

  const filename = `${slug}-${Date.now()}.html`;
  const tagsStr  = tags.join(', ');

  // ─── 9. HTML assembly ────────────────────────────────────────────────────
  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<title>${title}</title>`,
    '<style>body{font-family:Georgia,serif;max-width:740px;margin:40px auto;padding:0 20px;line-height:1.7;color:#292929}h1{font-size:2rem;margin-bottom:8px}h2{font-size:1.4rem;margin-top:2rem}img{width:100%;border-radius:8px;margin:24px 0}ul,ol{padding-left:1.5rem}li{margin-bottom:.4rem}</style>',
    '</head>',
    '<body>',
    `<h1>${title}</h1>`,
    `<img src="${imageUrl}" alt="${title}" width="1200" height="630">`,
    toHtml(humanized),
    `<!-- TAGS: ${tagsStr} -->`,
    '</body>',
    '</html>'
  ].join('\n');

  // ─── 10. SNS Repurpose Hooks (repurpose.js が参照) ──────────────────────
  // Xスレッド用: 記事本文の最初の意味ある一文
  const xHook = (() => {
    const firstMeaningfulLine = body.split('\n').find(l => l.trim().length > 40 && !l.trim().startsWith('#'));
    return (firstMeaningfulLine || title).trim().substring(0, 200);
  })();

  // TikTok用: 検索ワード形式のフック
  const tiktokHook = `Here's what nobody tells you about: ${title.substring(0, 50)}`;

  // YouTube Short用: 逆張り系フック
  const ytShortHook = `Most people get ${title.split(' ')[0] || 'this'} completely wrong.`;

  const articleUrl = `https://svqnmtn76r-lang.github.io/my-articles/${filename}`;

  const snsHooks = { xHook, tiktokHook, ytShortHook, articleUrl };

  // ─── 11. Write files ─────────────────────────────────────────────────────
  fs.writeFileSync(path.join(process.cwd(), filename), html, 'utf8');
  console.log(`HTML written: ${filename}`);

  // Metadata for GitHub Actions steps (repurpose.js も参照)
  const meta = { title, filename, slug, tags, tagsStr, imageUrl, picsumId, snsHooks };
  fs.writeFileSync(path.join(process.cwd(), 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  // Export for GitHub Actions environment
  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    fs.appendFileSync(githubOutput, `title=${title}\n`);
    fs.appendFileSync(githubOutput, `filename=${filename}\n`);
    fs.appendFileSync(githubOutput, `tags=${tagsStr}\n`);
    fs.appendFileSync(githubOutput, `image_url=${imageUrl}\n`);
    fs.appendFileSync(githubOutput, `article_url=${articleUrl}\n`);
  }

  console.log(`Tags: ${tagsStr}`);
  console.log(`Image: ${imageUrl}`);
  console.log(`Article URL: ${articleUrl}`);
}

main().catch(err => { console.error(err.message); process.exit(1); });
