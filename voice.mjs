// Night Crew voice handover: a tiny local page for leaving the crew a note before bed.
// Only node:http and node:fs. Serves http://localhost:4317 and saves runs/handover.json.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'

const PORT = 4317
const HOST = 'localhost'
const RUNS = 'runs'
const HANDOVER = `${RUNS}/handover.json`
const MAX_BODY = 16 * 1024
const MAX_TEXT = 4000

function readHandover() {
  try {
    const saved = JSON.parse(readFileSync(HANDOVER, 'utf8'))
    return typeof saved.text === 'string' && saved.text.trim() ? { text: saved.text, savedAt: saved.savedAt ?? null } : null
  } catch {
    return null
  }
}

// Newest finished shift in runs/ (read only): the newest *.data.json that reached the Verifier.
function readStatus() {
  if (!existsSync(RUNS)) return null
  const files = readdirSync(RUNS)
    .filter((name) => name.endsWith('.data.json'))
    .map((name) => ({ name, mtime: statSync(`${RUNS}/${name}`).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const { name } of files) {
    try {
      const { scout, fixer, verifier } = JSON.parse(readFileSync(`${RUNS}/${name}`, 'utf8'))
      if (!scout?.queue || !verifier?.verdicts) continue
      const count = (status) => verifier.verdicts.filter((v) => v.status === status).length
      const done = new Set([...(fixer?.attempts ?? []).map((a) => a.key), ...(fixer?.skippedAttempted ?? []).map((s) => s.key)])
      return {
        runId: name.slice(0, -'.data.json'.length),
        dryRun: Boolean(fixer?.dryRun),
        fetchedAt: scout.fetchedAt ?? null,
        queue: scout.queue.filter((i) => i.verdict === 'fixable' && !done.has(i.key)).length,
        openIssues: scout.beforeCount ?? scout.queue.length,
        candidates: count('candidate'),
        needsHuman: scout.queue.filter((i) => i.verdict === 'needs-human').length + count('needs-human'),
        gate: scout.qualityGateBefore ?? 'UNKNOWN',
      }
    } catch {
      // unreadable or half-written file: try the next one
    }
  }
  return null
}

function saveHandover(text) {
  mkdirSync(RUNS, { recursive: true })
  const handover = { text, savedAt: new Date().toISOString() }
  writeFileSync(`${HANDOVER}.tmp`, `${JSON.stringify(handover, null, 2)}\n`)
  renameSync(`${HANDOVER}.tmp`, HANDOVER)
  return handover
}

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(body)
}
const json = (res, status, value) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(value))

// Refuse cross-site posts: a browser page elsewhere cannot hand over on your behalf.
function sameOrigin(req) {
  const origin = req.headers.origin
  return !origin || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):4317$/.test(origin)
}

const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (req.method === 'GET' && path === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE)
  if (req.method === 'GET' && path === '/api/state') return json(res, 200, { handover: readHandover(), status: readStatus() })
  if (req.method === 'POST' && path === '/api/handover') {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Cross-origin handover refused.' })
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'Send JSON: {"text": "..."}' })
    let body = ''
    let tooBig = false
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > MAX_BODY) { tooBig = true; req.destroy() }
    })
    req.on('end', () => {
      if (tooBig) return
      let text
      try { text = JSON.parse(body).text } catch { return json(res, 400, { error: 'Body is not valid JSON.' }) }
      if (typeof text !== 'string' || !text.trim()) return json(res, 400, { error: 'Handover text is empty.' })
      if (text.length > MAX_TEXT) return json(res, 400, { error: `Handover is longer than ${MAX_TEXT} characters.` })
      try {
        const handover = saveHandover(text.trim())
        console.log(`[Voice]      handover saved ${handover.savedAt} (${handover.text.length} chars) -> ${HANDOVER}`)
        return json(res, 200, { ok: true, handover })
      } catch (error) {
        return json(res, 500, { error: `Could not save the handover: ${error.message}` })
      }
    })
    return
  }
  return json(res, 404, { error: 'Not found.' })
})

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is voice.mjs already running?` : error.message)
  process.exit(1)
})
server.listen(PORT, HOST, () => {
  console.log(`Night Crew voice handover: http://localhost:${PORT}`)
  console.log('Open it in Chrome or Edge to speak; typing works anywhere. Ctrl+C to stop.')
})

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>night crew · handover</title>
<style>
  :root {
    --paper: #faf8f4; --ink: #1f1b2d; --muted: #6f6a7d; --line: #e8e3ee;
    --lilac: #8b6fd6; --lilac-deep: #6a4fc0; --lilac-soft: #efe9fb; --lilac-pale: #f6f2fd;
    --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    --serif: Georgia, "Times New Roman", Times, serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  /* --bar-h is measured from the fixed handover bar by the script below; the fallback covers a two-line hint. */
  body { background: var(--paper); color: var(--ink); font: 16px/1.55 var(--sans); padding-bottom: calc(var(--bar-h, 190px) + 24px); }
  main { max-width: 880px; margin: 0 auto; padding: 24px 28px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 36px; }
  .wordmark { font-weight: 800; font-size: 20px; letter-spacing: -0.02em; display: flex; align-items: center; gap: 10px; }
  .wordmark .dot { width: 12px; height: 12px; border-radius: 50%; background: var(--lilac); box-shadow: 4px -3px 0 0 var(--paper) inset; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 13px; border-radius: 999px; font-size: 13px; font-weight: 600; background: var(--lilac-soft); color: var(--lilac-deep); }
  .pill.quiet { background: #fff; color: var(--muted); border: 1px solid var(--line); }
  .pill.ok { background: #e5f5ea; color: #1f6d3a; } .pill.bad { background: #fbe6e9; color: #a3263b; }
  h1 { font-size: clamp(30px, 4.6vw, 44px); line-height: 1.08; letter-spacing: -0.03em; font-weight: 800; margin: 0 0 14px; }
  h1 em { font-family: var(--serif); font-style: italic; font-weight: 400; color: var(--lilac-deep); letter-spacing: -0.01em; }
  .lede { color: var(--muted); font-size: 18px; max-width: 560px; margin: 0 0 32px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin: 0 0 14px; font-weight: 700; }
  .note { position: relative; background: var(--lilac-pale); border: 1px solid #e2d8f6; border-radius: 6px 6px 18px 6px; padding: 26px 28px 22px; transform: rotate(-0.6deg); box-shadow: 0 14px 30px -18px rgba(106, 79, 192, 0.45); margin-bottom: 36px; }
  .note::before { content: ""; position: absolute; top: -10px; left: 50%; width: 86px; height: 20px; transform: translateX(-50%) rotate(1.5deg); background: rgba(139, 111, 214, 0.22); border-radius: 3px; }
  .note p { margin: 0; white-space: pre-wrap; font-size: 19px; }
  .note p.empty { color: var(--muted); font-style: italic; font-family: var(--serif); }
  .note .meta { margin-top: 16px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-bottom: 14px; }
  .tile { background: #fff; border: 1px solid var(--line); border-radius: 18px; padding: 20px 20px 18px; }
  .tile .value { font-size: 34px; font-weight: 800; letter-spacing: -0.03em; line-height: 1.1; }
  .tile .label { color: var(--muted); font-size: 14px; margin-top: 4px; }
  .source { color: var(--muted); font-size: 14px; margin: 0 0 24px; }
  .bar { position: fixed; left: 0; right: 0; bottom: 0; background: linear-gradient(to top, var(--paper) 70%, rgba(250, 248, 244, 0)); padding: 26px 20px 20px; }
  .bar-inner { max-width: 880px; margin: 0 auto; }
  .composer { display: flex; align-items: flex-end; gap: 10px; background: #fff; border: 1.5px solid var(--line); border-radius: 30px; padding: 8px 8px 8px 22px; box-shadow: 0 12px 34px -20px rgba(31, 27, 45, 0.35); }
  .composer:focus-within { border-color: var(--lilac); }
  textarea { flex: 1; border: 0; outline: 0; resize: none; background: transparent; font: 17px/1.45 var(--sans); color: var(--ink); padding: 10px 0; max-height: 160px; min-height: 26px; }
  textarea::placeholder { color: #a7a1b4; }
  .mic { flex: none; width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--lilac-soft); color: var(--lilac-deep); cursor: pointer; display: grid; place-items: center; }
  .mic:hover { background: #e4dbf8; }
  .mic:disabled { opacity: 0.4; cursor: not-allowed; }
  .mic.recording { background: var(--lilac); color: #fff; animation: pulse 1.3s ease-out infinite; }
  @keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(139, 111, 214, 0.55); } 100% { box-shadow: 0 0 0 16px rgba(139, 111, 214, 0); } }
  .send { flex: none; height: 46px; padding: 0 22px; border-radius: 999px; border: 0; background: var(--ink); color: #fff; font: 700 15px var(--sans); cursor: pointer; }
  .send:hover { background: var(--lilac-deep); }
  .send:disabled { opacity: 0.45; cursor: not-allowed; }
  .hint { margin: 10px 6px 0; font-size: 14px; color: var(--muted); min-height: 20px; }
  .hint.done { color: var(--lilac-deep); font-weight: 700; font-size: 16px; }
  .hint.error { color: #a3263b; }
  @media (max-height: 820px) {
    header { margin-bottom: 24px; } .lede { margin-bottom: 22px; font-size: 17px; }
    .note { padding: 20px 24px 16px; margin-bottom: 26px; } .tile { padding: 14px 18px 12px; } .tile .value { font-size: 28px; }
  }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
</head>
<body>
<main>
  <header>
    <div class="wordmark"><span class="dot" aria-hidden="true"></span>night crew</div>
    <span class="pill quiet" id="today">tonight</span>
  </header>

  <h1>Tell the crew what <em>matters</em> tonight.</h1>
  <p class="lede">Speak or type a handover before bed. It lands at the top of tomorrow's morning report. The crew still never commits, pushes or merges.</p>

  <h2>Your handover</h2>
  <section class="note" aria-live="polite">
    <p id="note-text" class="empty">no handover yet</p>
    <div class="meta" id="note-meta"></div>
  </section>

  <h2>Last shift</h2>
  <section class="tiles">
    <div class="tile"><div class="value" id="t-queue">–</div><div class="label">queue</div></div>
    <div class="tile"><div class="value" id="t-candidates">–</div><div class="label">candidates</div></div>
    <div class="tile"><div class="value" id="t-human">–</div><div class="label">needs human</div></div>
    <div class="tile"><div class="value" id="t-gate">–</div><div class="label">quality gate</div></div>
  </section>
  <p class="source" id="source">No shift report found in runs/ yet.</p>
</main>

<div class="bar" id="bar">
  <div class="bar-inner">
    <form class="composer" id="form">
      <label class="sr" for="text">Handover</label>
      <textarea id="text" rows="1" maxlength="${MAX_TEXT}" placeholder="e.g. focus on legacy.js, leave pricing alone…"></textarea>
      <button type="button" class="mic" id="mic" aria-label="Start voice input" title="Speak">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>
      </button>
      <button type="submit" class="send" id="send">hand over</button>
    </form>
    <p class="hint" id="hint" aria-live="polite"></p>
  </div>
</div>

<script>
  const $ = (id) => document.getElementById(id)
  const text = $('text'), mic = $('mic'), send = $('send'), hint = $('hint')
  // Keep the page content clear of the fixed bar, whatever height the hint or textarea gives it.
  const fitBar = () => document.body.style.setProperty('--bar-h', $('bar').offsetHeight + 'px')
  new ResizeObserver(fitBar).observe($('bar'))
  window.addEventListener('resize', fitBar)
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) }
  const pill = (label, cls) => { const s = document.createElement('span'); s.className = 'pill' + (cls ? ' ' + cls : ''); s.textContent = label; return s }
  function setHint(message, cls) { hint.textContent = message; hint.className = 'hint' + (cls ? ' ' + cls : '') }
  function grow() { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 160) + 'px' }

  function showHandover(h) {
    const p = $('note-text'), meta = $('note-meta')
    meta.replaceChildren()
    if (!h) { p.textContent = 'no handover yet'; p.className = 'empty'; return }
    p.textContent = h.text; p.className = ''
    if (h.savedAt) meta.append(pill('saved ' + when(h.savedAt)))
  }
  function showStatus(s) {
    if (!s) return
    $('t-queue').textContent = s.queue
    $('t-candidates').textContent = s.candidates
    $('t-human').textContent = s.needsHuman
    const gate = $('t-gate'); gate.replaceChildren(pill(s.gate, s.gate === 'OK' ? 'ok' : s.gate === 'ERROR' ? 'bad' : ''))
    $('source').textContent = 'From run ' + s.runId + (s.dryRun ? ' (dry run)' : '') + (s.fetchedAt ? ', issues fetched ' + when(s.fetchedAt) : '') + '.'
  }
  fetch('/api/state').then((r) => r.json()).then((state) => { showHandover(state.handover); showStatus(state.status) }).catch(() => setHint('Could not reach the Night Crew server. Is node voice.mjs still running?', 'error'))

  // Voice input: Chrome and Edge expose (webkit)SpeechRecognition; elsewhere typing still works.
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  let rec = null, recording = false, base = ''
  if (!Recognition) {
    mic.disabled = true
    mic.title = 'Voice input is not available in this browser'
    setHint('Voice input is not available in this browser (it needs Chrome or Edge). You can still type your handover.')
  } else {
    rec = new Recognition()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = navigator.language || 'en-US'
    rec.onresult = (event) => {
      let heard = ''
      for (let i = 0; i < event.results.length; i++) heard += event.results[i][0].transcript
      text.value = (base ? base + ' ' : '') + heard.trim()
      grow()
    }
    rec.onerror = (event) => {
      setHint(event.error === 'not-allowed' ? 'Microphone access was blocked. Allow it in the address bar, or just type.' : 'Voice input stopped (' + event.error + '). You can keep typing.', 'error')
    }
    rec.onend = () => { recording = false; mic.classList.remove('recording'); mic.setAttribute('aria-label', 'Start voice input') }
    mic.addEventListener('click', () => {
      if (recording) { rec.stop(); return }
      base = text.value.trim()
      try {
        rec.start()
        recording = true
        mic.classList.add('recording')
        mic.setAttribute('aria-label', 'Stop voice input')
        setHint('Listening… tap the mic again to stop. You can edit the text afterwards.')
      } catch (error) { setHint('Could not start voice input: ' + error.message, 'error') }
    })
  }

  text.addEventListener('input', grow)
  text.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) $('form').requestSubmit() })
  $('form').addEventListener('submit', async (event) => {
    event.preventDefault()
    if (recording) rec.stop()
    const value = text.value.trim()
    if (!value) { setHint('Say or type something first.', 'error'); text.focus(); return }
    send.disabled = true
    try {
      const res = await fetch('/api/handover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: value }) })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'HTTP ' + res.status)
      showHandover(body.handover)
      text.value = ''; grow()
      setHint('got it. go to sleep.', 'done')
    } catch (error) {
      setHint('Not saved: ' + error.message, 'error')
    } finally {
      send.disabled = false
    }
  })
</script>
</body>
</html>
`
