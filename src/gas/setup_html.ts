// The setup sidebar. Plain HTML so the whole app ships as one Code.js file.
export const SETUP_HTML = `<!doctype html>
<html><head><base target="_top"><meta charset="utf-8">
<style>
  body { font: 13px/1.45 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #202124; margin: 12px; }
  h2 { font-size: 15px; margin: 0 0 8px; }
  label { display: block; font-weight: 600; margin: 12px 0 4px; }
  input { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid #c4c7c5; border-radius: 6px; font: inherit; }
  .hint { color: #5f6368; font-size: 12px; margin-top: 3px; }
  .hint a { color: #0b57d0; }
  details { margin-top: 14px; }
  summary { cursor: pointer; font-weight: 600; }
  button { margin-top: 16px; width: 100%; padding: 9px; border: 0; border-radius: 6px; background: #0b57d0; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { background: #a8c7fa; }
  #out { margin-top: 14px; white-space: pre-wrap; }
  #link { display: none; margin-top: 10px; padding: 10px; background: #e8f0fe; border-radius: 6px; word-break: break-all; }
  .warn { margin-top: 14px; padding: 8px; background: #fef7e0; border-radius: 6px; font-size: 12px; }
</style></head>
<body>
<h2>Set up your Family Hub</h2>
<div class="hint">Takes about 5 minutes. Keys are stored in this script's private properties, not in the Sheet.</div>

<label for="telegramToken">1. Telegram bot token</label>
<input id="telegramToken" type="password" autocomplete="off" placeholder="123456789:ABC…">
<div class="hint">In Telegram, message <a href="https://t.me/BotFather" target="_blank">@BotFather</a>, send /newbot, and copy the token. <span id="tokState"></span></div>

<label for="geminiKey">2. Gemini API key (free)</label>
<input id="geminiKey" type="password" autocomplete="off" placeholder="AIza…">
<div class="hint">Get one at <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a>. Lets the bot read receipts and free-form messages. Optional. <span id="gemState"></span></div>

<label for="timezone">3. Time zone</label>
<input id="timezone" placeholder="America/Los_Angeles">

<label for="currency">4. Currency</label>
<input id="currency" maxlength="3" placeholder="USD">

<details><summary>Other AI providers (optional)</summary>
  <label for="openrouterKey">OpenRouter key</label>
  <input id="openrouterKey" type="password" autocomplete="off">
  <div class="hint">Used if Gemini is out of quota. <span id="orState"></span></div>
  <label for="groqKey">Groq key</label>
  <input id="groqKey" type="password" autocomplete="off">
  <div class="hint"><span id="groqState"></span></div>
</details>

<button id="go">Save and start</button>
<div id="out"></div>
<div id="link"></div>

<div class="warn">Do not share edit access to this Sheet. Editors can read the keys. Family members only need Telegram.</div>

<script>
  const $ = (id) => document.getElementById(id);
  const saved = (el, yes) => { el.textContent = yes ? '(saved ✓, leave blank to keep)' : ''; };
  google.script.run.withSuccessHandler((s) => {
    $('timezone').value = s.timezone || '';
    $('currency').value = s.currency || 'USD';
    saved($('tokState'), s.hasToken); saved($('gemState'), s.hasGemini);
    saved($('orState'), s.hasOpenrouter); saved($('groqState'), s.hasGroq);
  }).getSetupState();

  $('go').onclick = () => {
    $('go').disabled = true;
    $('out').textContent = 'Working… (Google may ask you to authorize the first time)';
    $('link').style.display = 'none';
    const form = {};
    for (const k of ['telegramToken', 'geminiKey', 'openrouterKey', 'groqKey', 'timezone', 'currency']) form[k] = $(k).value;
    google.script.run
      .withSuccessHandler((r) => {
        $('go').disabled = false;
        $('out').textContent = r.lines.join('\\n');
        for (const k of ['telegramToken', 'geminiKey', 'openrouterKey', 'groqKey']) $(k).value = '';
        if (r.link) {
          const a = document.createElement('a');
          a.href = r.link; a.target = '_blank'; a.textContent = r.link;
          $('link').replaceChildren(a);
          $('link').style.display = 'block';
        }
      })
      .withFailureHandler((e) => { $('go').disabled = false; $('out').textContent = 'Error: ' + e.message; })
      .runSetup(form);
  };
</script>
</body></html>`;
