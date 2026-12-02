// Hermetic test for the settings routes: mounts them on a throwaway HTTP server,
// points DSH_HOME at a temp directory so the real settings file is untouched,
// and deliberately leaves the token unreadable so no live kernel is contacted.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'siyuan-notes-'))
process.env.DSH_HOME = home
process.env.SIYUAN_TOKEN = ''
process.env.SIYUAN_CONF = ''

const { __internal } = await import('../index.js')

const row = {
  baseUrl: 'http://127.0.0.1:6806',
  tokenFile: join(home, 'no-such-conf.json'),
  notebook: '',
  timeoutMs: 20000,
}

const routes = __internal.makeRoutes(row)
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  const route = routes.find((candidate) => candidate.path === path)
  if (!route) {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('no route')
    return
  }
  await route.handler(req, res)
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

async function call(method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: JSON.parse(text) }
}

try {
  assert.equal(__internal.settingsPath(), join(home, 'siyuan-notes', 'settings.json'))

  const initial = await call('GET', '/api/siyuan-notes/state')
  assert.equal(initial.status, 200)
  assert.deepEqual(initial.body.overrides, [])
  assert.equal(initial.body.settings.notebook, '')
  assert.equal(initial.body.row.tokenFile, row.tokenFile)
  assert.equal(initial.body.token.ok, false)
  assert.equal(initial.body.kernel.ok, false)
  assert.equal(initial.body.notebook.ok, false)
  // No token means no connection, so the page gets an actionable onboarding hint
  // instead of a bare error.
  assert.equal(typeof initial.body.hint, 'string')
  assert.ok(initial.body.hint.length > 0)
  assert.equal(typeof initial.body.app.found, 'boolean')
  assert.equal(initial.body.recommendation.ok, false)

  const badUrl = await call('POST', '/api/siyuan-notes/settings', { baseUrl: 'ftp://nope' })
  assert.equal(badUrl.status, 400)
  assert.match(badUrl.body.error, /http/)

  const badTimeout = await call('POST', '/api/siyuan-notes/settings', { timeoutMs: 10 })
  assert.equal(badTimeout.status, 400)

  const empty = await call('POST', '/api/siyuan-notes/settings', {})
  assert.equal(empty.status, 400)

  const saved = await call('POST', '/api/siyuan-notes/settings', {
    notebook: '20261030080350-tzt4pwi',
    timeoutMs: '45000',
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.settings.notebook, '20261030080350-tzt4pwi')
  assert.equal(saved.body.settings.timeoutMs, 45000)
  assert.deepEqual(saved.body.overrides.sort(), ['notebook', 'timeoutMs'])

  const onDisk = JSON.parse(readFileSync(join(home, 'siyuan-notes', 'settings.json'), 'utf8'))
  assert.equal(onDisk.notebook, '20261030080350-tzt4pwi')

  // Values from the file win over the bundle row.
  const reread = await call('GET', '/api/siyuan-notes/state')
  assert.equal(reread.body.settings.notebook, '20261030080350-tzt4pwi')
  assert.equal(reread.body.row.notebook, '')

  // The pre-0.3 field name still lands on `notebook`.
  const legacy = await call('POST', '/api/siyuan-notes/settings', { defaultNotebook: '20261008113024-3u3eikl' })
  assert.equal(legacy.status, 200)
  assert.equal(legacy.body.settings.notebook, '20261008113024-3u3eikl')

  // An empty string drops the override and falls back to the row.
  const cleared = await call('POST', '/api/siyuan-notes/settings', { notebook: '' })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.body.settings.notebook, '')
  assert.ok(!cleared.body.overrides.includes('notebook'))

  // Same rule for connection fields: "" means "use the deployment default".
  const badPort = await call('POST', '/api/siyuan-notes/settings', { baseUrl: 'http://127.0.0.1:6999' })
  assert.equal(badPort.body.settings.baseUrl, 'http://127.0.0.1:6999')
  const portCleared = await call('POST', '/api/siyuan-notes/settings', { baseUrl: '' })
  assert.equal(portCleared.status, 200)
  assert.equal(portCleared.body.settings.baseUrl, row.baseUrl)
  assert.ok(!portCleared.body.overrides.includes('baseUrl'))

  const badJson = await fetch(base + '/api/siyuan-notes/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  })
  assert.equal(badJson.status, 400)

  const wrongMethod = await call('GET', '/api/siyuan-notes/settings')
  assert.equal(wrongMethod.status, 405)

  const reset = await call('POST', '/api/siyuan-notes/settings', { reset: true })
  assert.equal(reset.status, 200)
  assert.deepEqual(reset.body.overrides, [])

  // Without a readable token the candidate route fails closed, before any socket
  // is opened, and reports the same actionable connection hint as the tools.
  const noKernel = await call('GET', '/api/siyuan-notes/notes')
  assert.equal(noKernel.status, 500)
  assert.equal(noKernel.body.ok, false)
  assert.match(noKernel.body.error, /思源/)

  // ---- `@` candidates, against a stub kernel ------------------------------
  // The route's job is shaping and escaping: a stub kernel records the SQL it
  // receives and answers with two documents, so nothing here touches SiYuan.
  const token = 'stub-token'
  const statements = []
  const kernel = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const payload = chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const send = (body) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.authorization !== `Token ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: -1, msg: 'auth failed' }))
      return
    }
    if (path === '/api/query/sql') {
      const stmt = String(payload.stmt ?? '')
      statements.push(stmt)
      // The browse root labels each notebook with a real document count.
      if (stmt.includes('COUNT(*) AS n')) {
        send({
          code: 0,
          data: [
            { box: 'box-inbox', n: 4 },
            { box: 'box-study', n: 402 },
            { box: 'box-work', n: 3 },
          ],
        })
        return
      }
      // One fixture per notebook, so the browse assertions can tell a folder
      // level from a search result without a real kernel.
      if (stmt.includes("box = 'box-work'")) {
        send({
          code: 0,
          data: [
            { id: 'doc-1', content: '系统常用功能概述', box: 'box-work', updated: '20261202090000', hpath: '/工作知识总结/客户使用材料/系统常用功能概述' },
            { id: 'doc-2', content: '如何维护打印机', box: 'box-work', updated: '20261201120000', hpath: '/工作知识总结/客户使用材料/如何维护打印机' },
            { id: 'doc-3', content: '常见问题Q&A', box: 'box-work', updated: '20261130080000', hpath: '/工作知识总结/常见问题Q&A' },
            // A document holding sub-documents: it is both a row to reference and
            // a folder to drill into, so the host must merge the pair.
            { id: 'doc-4', content: '客户使用材料', box: 'box-work', updated: '20261129080000', hpath: '/工作知识总结/客户使用材料' },
          ],
        })
        return
      }
      send({
        code: 0,
        data: [
          { id: '20261126102203-5k37xoj', content: '英语基础语法学习笔记', box: 'box-inbox', updated: '20261126102203', hpath: '/英语' },
          { id: '20261010064830-ldsr8s5', content: '周度总结', box: 'box-study', updated: '20261010064830', hpath: '/周报' },
        ],
      })
      return
    }
    if (path === '/api/notebook/lsNotebooks') {
      send({
        code: 0,
        data: {
          notebooks: [
            { id: 'box-inbox', name: '收集箱', closed: false, subFileCount: 4 },
            { id: 'box-study', name: '学习', closed: false, subFileCount: 402 },
            { id: 'box-work', name: '工作', closed: false, subFileCount: 3 },
          ],
        },
      })
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end('{}')
  })
  await new Promise((resolve) => kernel.listen(0, '127.0.0.1', resolve))
  const tokenFile = join(home, 'stub-conf.json')
  writeFileSync(tokenFile, JSON.stringify({ api: { token } }))
  mkdirSync(join(home, 'stub'), { recursive: true })

  const mentionRoutes = __internal.makeRoutes({
    baseUrl: `http://127.0.0.1:${kernel.address().port}`,
    tokenFile,
    notebook: 'box-inbox',
    timeoutMs: 20000,
  })
  const mentionServer = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    const route = mentionRoutes.find((candidate) => candidate.path === path)
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('no route')
      return
    }
    await route.handler(req, res)
  })
  await new Promise((resolve) => mentionServer.listen(0, '127.0.0.1', resolve))
  const mentionBase = `http://127.0.0.1:${mentionServer.address().port}`

  async function callMention(path, options = {}) {
    const response = await fetch(mentionBase + path, { headers: { accept: 'application/json' }, ...options })
    return { status: response.status, body: await response.json() }
  }

  // Nothing typed yet: the newest documents, shaped for the menu.
  const recent = await callMention('/api/siyuan-notes/notes')
  assert.equal(recent.status, 200)
  assert.equal(recent.body.ok, true)
  assert.deepEqual(recent.body.notes.map((note) => note.title), ['英语基础语法学习笔记', '周度总结'])
  assert.deepEqual(recent.body.notes[0], {
    id: '20261126102203-5k37xoj',
    title: '英语基础语法学习笔记',
    notebook: '收集箱',
    updated: '2026-11-26',
    path: '/英语',
  })
  assert.match(statements.at(-1), /WHERE type = 'd' ORDER BY updated DESC LIMIT 20$/)

  // A query narrows by title and lowers the cap.
  const filtered = await callMention(`/api/siyuan-notes/notes?q=${encodeURIComponent('语法')}&limit=5`)
  assert.equal(filtered.status, 200)
  assert.match(statements.at(-1), /content LIKE '%语法%' ESCAPE '\\'/)
  assert.match(statements.at(-1), /LIMIT 5$/)

  // LIKE wildcards in the query are matched literally, and quotes are doubled.
  await callMention(`/api/siyuan-notes/notes?q=${encodeURIComponent("100%_it's")}`)
  assert.match(statements.at(-1), /LIKE '%100\\%\\_it''s%' ESCAPE '\\'/)

  // The cap is clamped server-side, so the menu cannot ask for the whole library.
  await callMention('/api/siyuan-notes/notes?limit=999')
  assert.match(statements.at(-1), /LIMIT 50$/)
  await callMention('/api/siyuan-notes/notes?limit=0')
  assert.match(statements.at(-1), /LIMIT 20$/)

  // ---- folder browsing (`@/`) ---------------------------------------------
  // The root level lists notebooks, biggest first.
  const root = await callMention('/api/siyuan-notes/notes?path=/')
  assert.equal(root.status, 200)
  assert.deepEqual(root.body.folders.map((folder) => [folder.name, folder.count]), [['学习', 402], ['收集箱', 4], ['工作', 3]])
  assert.equal(root.body.folders[2].path, '/工作')
  // The id rides along so the composer can cite a whole notebook.
  assert.equal(root.body.folders[2].id, 'box-work')
  assert.deepEqual(root.body.notes, [])

  // One level in: every path under the notebook collapses into one folder row.
  const level = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('/工作/')}`)
  assert.equal(level.status, 200)
  assert.deepEqual(level.body.folders, [{ name: '工作知识总结', path: '/工作/工作知识总结', count: 4 }])
  assert.deepEqual(level.body.notes, [])
  assert.match(statements.at(-1), /hpath LIKE '\/%' ESCAPE '\\'/)

  // A deeper level lists its sub-folders first and its own documents after.
  const deep = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('/工作/工作知识总结/')}`)
  assert.deepEqual(deep.body.folders, [])
  assert.deepEqual(deep.body.notes.map((note) => note.title).sort(), ['常见问题Q&A', '客户使用材料'].sort())
  const merged = deep.body.notes.find((note) => note.title === '客户使用材料')
  assert.equal(merged.children, 2)
  assert.equal(merged.path, '/工作知识总结/客户使用材料')
  assert.match(statements.at(-1), /hpath LIKE '\/工作知识总结\/%' ESCAPE '\\'/)

  // The same level reached the way the composer now spells it: no leading `/`.
  const spelled = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('工作/工作知识总结/')}`)
  assert.deepEqual(spelled.body.folders, deep.body.folders)
  assert.deepEqual(spelled.body.notes.map((note) => note.title), deep.body.notes.map((note) => note.title))

  // Below the merged document its children are ordinary rows again.
  const children = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('/工作/工作知识总结/客户使用材料/')}`)
  assert.deepEqual(children.body.folders, [])
  assert.deepEqual(children.body.notes.map((note) => note.title).sort(), ['如何维护打印机', '系统常用功能概述'].sort())

  // The trailing segment is a live filter until the user settles it with `/`.
  const typed = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('/工作/工作知识总结/客')}`)
  assert.deepEqual(typed.body.folders, [])
  assert.deepEqual(typed.body.notes.map((note) => note.title), ['客户使用材料'])

  // An unknown notebook is an empty level, not an error.
  const missingBook = await callMention(`/api/siyuan-notes/notes?path=${encodeURIComponent('/不存在/')}`)
  assert.equal(missingBook.status, 200)
  assert.deepEqual(missingBook.body.folders, [])

  // Only GET: the route never mutates anything.
  const posted = await callMention('/api/siyuan-notes/notes', { method: 'POST' })
  assert.equal(posted.status, 405)

  kernel.close()
  mentionServer.close()

  // Ranking: the notebook written to most recently wins; without recency data an
  // inbox-style name outranks a big library, and the reason stays explainable.
  const rankingBooks = [
    { id: 'a', name: '工作', closed: false, docCount: 3 },
    { id: 'b', name: '收集箱', closed: false, docCount: 4 },
    { id: 'c', name: '学习', closed: false, docCount: 402 },
    { id: 'd', name: '已关闭', closed: true, docCount: 9 },
  ]
  const openBooks = rankingBooks.filter((book) => !book.closed)
  const byRecency = __internal.rankNotebooks(openBooks, new Map([['a', '20261126020119'], ['b', '20260101000000']]))
  assert.equal(byRecency[0].id, 'a')
  assert.match(byRecency[0].reason, /最近有写入/)
  assert.equal(byRecency.length, 3)
  const byName = __internal.rankNotebooks(openBooks, new Map())
  assert.equal(byName[0].name, '收集箱')
  assert.match(byName[0].reason, /收集箱/)
  assert.ok(__internal.startSiYuanHint('').includes('启动'))
  assert.equal(typeof __internal.discoverSiYuanApp(), 'string')

  console.log('routes.test.mjs OK')
} finally {
  server.close()
  rmSync(home, { recursive: true, force: true })
}
