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
      .filter(f => f.endsWith('.html') && !['callback.html','privacy.html','tos.html','index.html','terms.html'].includes(f))
      .sort()
      .slice(-6); // last 6 articles
    for (const f of htmlFiles) {
      const slug = f.replace(/-\d+\.html$/, '').replace(/-/g, ' ');
      recentTitles.push(slug);
    }
  } catch (_) {}

  const recentTitlesSection = recentTitles.length > 0
    ? recentTitles.map(t => `- ${t}`).join('\n')
    : '- none yet';

  // ─── 2. Call Claude API ─────────────────────────────────────────────────
  console.log('Calling Claude API...');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key':         apiKey,
      'anthropic-version': '2023-06-01',
      'content-type':      'application/json'
    },
    body: JSON.stringify({
      model:      'claude-haiku-4-5-20251001',
      max_tokens: 800,
      system: `You are a personal essay writer for Medium who specializes in two high-performing themes:

THEME A — Psychology & Hidden Patterns of Human Behavior
THEME B — Money, Work & The Lies We Tell Ourselves

You write ONLY in first-person ("I", "my", "I've noticed", "I tried").
Target read time: 2-3 minutes (500-700 words MAXIMUM. Never exceed 700 words.)
You ALWAYS use specific numbers, timeframes, and real-feeling details.
You ALWAYS challenge a common belief or assumption in your title.
You NEVER use: "In conclusion", "Furthermore", "Leverage", "Delve into", "Utilize", "In today's world", "Additionally", "Optimal", "Facilitate".

VIRAL TITLE FORMULA (rotate through these patterns — do NOT reuse the same pattern twice in a row):
- "I [did specific thing] for [timeframe]. Here's What Nobody Tells You."
- "The [Noun] Nobody Talks About (And Why It's Destroying Your [Life/Career/Money])"
- "Stop [common advice]. Do This Instead."
- "Why [common belief] Is Actually Making You [worse outcome]"
- "The Real Reason You [relatable problem] (It's Not What You Think)"
- "I Was Wrong About [topic]. Here's What Changed My Mind."

STRUCTURE (strictly follow this every time):
1. Hook (2-3 sentences max) — Start with a provocative statement or uncomfortable truth. Do NOT start with "I".
2. The Setup — Personal story or observation that creates tension (100-150 words)
3. The Insight — The counterintuitive truth or hidden pattern (150-200 words)
4. What To Do — 2-3 concrete, specific steps (150-200 words)
5. Closing — One memorable sentence that reframes everything

OUTPUT FORMAT (strictly follow):
TITLE: [your title here]
---
[article body, 500-700 words, no subheadings needed]`,
      messages: [{
        role:    'user',
        content: `Write a Medium article. Alternate between Theme A and Theme B.

Theme A examples (do NOT copy — create original variations):
- The reason you keep procrastinating is not laziness, it is fear of success
- Why your productive morning routine is actually making you less effective
- The hidden cost of being the reliable person in every group
- What scrolling at night is really doing to your decision-making
- The psychological trap of always needing to be right

Theme B examples (do NOT copy — create original variations):
- The salary negotiation mistake that costs you $50,000 over 10 years
- Why passion is the worst career advice ever given
- The real reason you cannot save money (it is not about discipline)
- How hustle culture keeps you broke and too tired to notice
- The financial conversation couples avoid until it is too late

Recent titles to AVOID (do not write similar topics):
${recentTitlesSection}

Write the full article now. Follow the output format exactly (TITLE: then --- then body).
Keep it under 700 words. Make it feel like a real person wrote it, not AI.`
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
  const body  = lines
    .filter(l => !l.startsWith('TITLE:') && l.trim() !== '---')
    .join('\n').trim();
  if (!title) throw new Error('Could not extract title from Claude response');
  console.log(`Title: ${title}`);

  // ─── 4. Humanizer ───────────────────────────────────────────────────────
  let humanized = body;
  const replacements = [
    [/\bIn conclusion,?/gi,           'Here is the thing —'],
    [/\bIn summary,?/gi,              'All in all,'],
    [/\bTo summarize,?/gi,            'In short,'],
    [/\bFurthermore,?/gi,             'And here is what makes it worse:'],
    [/\bMoreover,?/gi,                "What's more,"],
    [/\bAdditionally,?/gi,            'Also,'],
    [/\bConsequently,?/gi,            'As a result,'],
    [/\bIt is worth noting that/gi,   'Worth pausing on:'],
    [/\bIt's worth noting that/gi,    'Worth pausing on:'],
    [/\bIt is important to/gi,        'You need to'],
    [/\bIt's important to/gi,         'Make sure to'],
    [/\bIt is essential to/gi,        'You need to'],
    [/\bIt's essential to/gi,         'You need to'],
    [/\bAs we navigate/gi,            'As we deal with'],
    [/\bNavigating the/gi,            'Dealing with the'],
    [/\bIn today's (world|landscape|era|digital age)/gi, 'Right now,'],
    [/\bIn the (modern|current|contemporary) (world|era|landscape)/gi, 'Today,'],
    [/\bLeverage\b/g,                 'Use'],
    [/\bLeveraging\b/g,               'Using'],
    [/\bUtilize\b/g,                  'Use'],
    [/\bUtilizing\b/g,                'Using'],
    [/\bDelve into\b/gi,              'Look at'],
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
    [/\bOptimal\b/gi,                 'Best'],
    [/\bFacilitate\b/gi,              'Help'],
    [/\bImplement\b/gi,               'Use'],
    [/\bTransform\b/g,                'Change'],
  ];
  for (const [from, to] of replacements) humanized = humanized.replace(from, to);

  // ─── 5. Tag generation ───────────────────────────────────────────────────
  const combined = (title + ' ' + body).toLowerCase();
  const tags = [];

  const tagRules = [
    { pattern: /\bai\b|artificial intelligence|machine learning|chatgpt|llm|automation/, tag: 'Artificial Intelligence' },
    { pattern: /career|job|hiring|workplace|profession|office/,                          tag: 'Career Advice' },
    { pattern: /future|2025|2026|revolution|trend|emerging/,                             tag: 'Future Of Work' },
    { pattern: /productiv|focus|habit|routine|efficiency|time management/,               tag: 'Productivity' },
    { pattern: /money|income|salary|earn|debt|budget|wealth|financial|passive/,          tag: 'Finance' },
    { pattern: /health|mental|stress|burnout|anxiety|wellbeing|balance|mindful/,        tag: 'Mental Health' },
    { pattern: /relationship|partner|marriage|love|social|friend|dating/,               tag: 'Relationships' },
    { pattern: /sleep|rest|recovery|energy|tired/,                                      tag: 'Health' },
    { pattern: /psychology|mindset|brain|cognitive|behavior|procrastinat/,              tag: 'Psychology' },
    { pattern: /learn|skill|growth|improve|develop|education|course|master/,            tag: 'Self Improvement' },
    { pattern: /leader|manage|team|remote|hybrid|culture|organization/,                 tag: 'Leadership' },
  ];

  for (const { pattern, tag } of tagRules) {
    if (combined.match(pattern) && !tags.includes(tag)) tags.push(tag);
  }

  // always add
  for (const t of ['Mind', 'Life']) {
    if (!tags.includes(t)) tags.push(t);
  }

  tags.splice(5);

  // fallbacks to reach 5
  const fallbacks = ['Self Improvement', 'Mind', 'Life', 'Society', 'Productivity', 'Mental Health', 'Psychology'];
  for (const f of fallbacks) {
    if (tags.length >= 5) break;
    if (!tags.includes(f)) tags.push(f);
  }

  // ─── 6. Image (picsum.photos) ────────────────────────────────────────────
  const t = title.toLowerCase();
  const picsumMap = [
    { pattern: /audit|checklist|assess/,              id: '1181671' },
    { pattern: /4.day|four.day|work week/,            id: '375' },
    { pattern: /\bai\b|artificial intelligence/,      id: '180' },
    { pattern: /career|job|hiring/,                   id: '342' },
    { pattern: /startup|entrepreneur/,                id: '3182776' },
    { pattern: /productiv|efficiency/,                id: '1181' },
    { pattern: /future|revolution/,                   id: '325' },
    { pattern: /money|income|revenue|earn|debt/,      id: '210' },
    { pattern: /health|mental|wellbeing|burnout/,     id: '1506' },
    { pattern: /sleep|tired|rest/,                    id: '935743' },
    { pattern: /relationship|partner|love/,           id: '1024' },
    { pattern: /learn|skill|education/,               id: '159711' },
    { pattern: /remote|hybrid/,                       id: '4226122' },
    { pattern: /leader|manage|team/,                  id: '3182553' },
    { pattern: /psychology|mindset|brain/,            id: '3756527' },
  ];

  const matched = picsumMap.find(({ pattern }) => t.match(pattern));
  const picsumId = matched ? matched.id : String((title.length * 7 + 100) % 500 + 1);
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
    let listType = '';

    function flushParagraph() {
      if (paragraphLines.length > 0) {
        result += '<p>' + paragraphLines.join(' ') + '</p>\n';
        paragraphLines = [];
      }
    }
    function closeList() {
      if (listType) { result += `</${listType}>\n`; listType = ''; }
    }

    for (const line of md.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        flushParagraph();
        continue;
      }
      if (trimmed.match(/^### /)) {
        closeList(); flushParagraph();
        result += `<h3>${inline(trimmed.replace(/^###\s+/, ''))}</h3>\n`;
      } else if (trimmed.match(/^## /)) {
        closeList(); flushParagraph();
        result += `<h2>${inline(trimmed.replace(/^##\s+/, ''))}</h2>\n`;
      } else if (trimmed.match(/^# /)) {
        closeList(); flushParagraph();
      } else if (trimmed.match(/^[-*] /)) {
        flushParagraph();
        if (listType !== 'ul') { closeList(); result += '<ul>\n'; listType = 'ul'; }
        result += `<li>${inline(trimmed.replace(/^[-*]\s+/, ''))}</li>\n`;
      } else if (trimmed.match(/^\d+\. /)) {
        flushParagraph();
        if (listType !== 'ol') { closeList(); result += '<ol>\n'; listType = 'ol'; }
        result += `<li>${inline(trimmed.replace(/^\d+\.\s+/, ''))}</li>\n`;
      } else {
        closeList();
        paragraphLines.push(inline(trimmed));
      }
    }
    closeList();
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

  // ─── 10. SNS Repurpose Hooks ─────────────────────────────────────────────
  const xHook = (() => {
    const firstMeaningfulLine = body.split('\n').find(l => l.trim().length > 40 && !l.trim().startsWith('#'));
    return (firstMeaningfulLine || title).trim().substring(0, 200);
  })();

  const tiktokHook = `Here's what nobody tells you about: ${title.substring(0, 50)}`;
  const ytShortHook = `Most people get ${title.split(' ')[0] || 'this'} completely wrong.`;
  const articleUrl = `https://svqnmtn76r-lang.github.io/my-articles/${filename}`;
  const snsHooks = { xHook, tiktokHook, ytShortHook, articleUrl };

  // ─── 11. Write files ─────────────────────────────────────────────────────
  fs.writeFileSync(path.join(process.cwd(), filename), html, 'utf8');
  console.log(`HTML written: ${filename}`);

  const meta = { title, filename, slug, tags, tagsStr, imageUrl, picsumId, snsHooks };
  fs.writeFileSync(path.join(process.cwd(), 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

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
