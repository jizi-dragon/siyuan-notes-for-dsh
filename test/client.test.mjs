// Offline sanity check for the client half: load client.js with a stub module
// loader, render the panel in its loading, loaded and error states, and verify
// the slots it registers. No browser, no build step.
const sampleState = {
  ok: true,
  settingsFile: 'C:\\Users\\Administrator\\.dsh\\siyuan-notes\\settings.json',
  settings: {
    notebook: '20261008113024-3u3eikl',
    baseUrl: 'http://127.0.0.1:6806',
    tokenFile: 'D:/DDUP/jizi/conf/conf.json',
    defaultDocId: '',
    timeoutMs: 20000,
  },
  row: {},
  overrides: ['notebook'],
  token: { ok: true },
  kernel: {
    ok: true,
    notebooks: [
      { id: '20261008113024-3u3eikl', name: '收集箱', closed: false, docCount: 12 },
      { id: '20261030080350-tzt4pwi', name: '我的笔记本', closed: false, docCount: 0 },
      { id: '20261030120000-closed0', name: '已关闭', closed: true, docCount: 3 },
    ],
  },
  notebook: { ok: true, id: '20261008113024-3u3eikl', name: '收集箱', auto: false, docCount: 12 },
  app: { found: true, path: 'D:/software/siyuan/SiYuan.exe' },
  recommendation: { ok: false, error: '' },
  hint: '',
}

const APP_PATH = 'D:/software/siyuan/SiYuan.exe'

const sampleDraft = '20261008113024-3u3eikl'

let queue = []

const ReactStub = {
  createElement(tag, props, ...children) {
    return { tag, props: props || {}, children }
  },
  useState(initial) {
    const value = queue.length > 0 ? queue.shift() : initial
    return [value, () => {}]
  },
  useEffect() {},
  useCallback(fn) {
    return fn
  },
  useMemo(factory) {
    return factory()
  },
}

async function load(language, suffix) {
  let captured = null
  globalThis.window = {
    __ModuleLoader__: {
      load(config) {
        captured = config
      },
    },
  }
  Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true })
  await import(`../client.js${suffix}`)
  if (!captured || captured.id !== 'siyuan-notes-for-dsh') throw new Error('client module did not register')
  return captured
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children || []).map(textOf).join('')
}

function walk(node, out) {
  if (!node || typeof node !== 'object') return
  out.nodes += 1
  if (node.tag === 'button') {
    const label = textOf(node)
    if (label) out.buttons.push(label)
  }
  if (node.tag === 'select') {
    out.selects += 1
    out.optionLabels.push(...(node.children || []).filter((child) => child && child.tag === 'option').map(textOf))
  }
  if (node.tag === 'input') out.inputs += 1
  if (node.tag === 'div' || node.tag === 'span') out.text.push(textOf(node))
  for (const child of node.children || []) walk(child, out)
}

function inspect(label, panelElement) {
  const out = { nodes: 0, buttons: [], inputs: 0, selects: 0, optionLabels: [], text: [] }
  walk(panelElement, out)
  console.log(
    `${label}: nodes=${out.nodes} inputs=${out.inputs} selects=${out.selects} options=${JSON.stringify(out.optionLabels)} buttons=${JSON.stringify(out.buttons)}`,
  )
  return out
}

for (const [language, suffix] of [
  ['zh-CN', '?zh'],
  ['en-US', '?en'],
]) {
  const captured = await load(language, suffix)
  const mod = captured.factory((id) => {
    if (id === 'react') return ReactStub
    throw new Error(`unexpected require(${id})`)
  })
  const registrations = []
  const ctx = {
    slots: {
      inject(name, fn) {
        fn()
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component })
        return () => {}
      },
    },
  }
  mod.apply(ctx)
  const section = registrations.find((entry) => entry.descriptor.name === 'settings.section')
  const bundleConfig = registrations.find((entry) => entry.descriptor.name === 'plugins.bundle.config')
  const nav = section.descriptor.label()
  console.log(
    `[${language}] inject=${JSON.stringify(mod.inject)} nav=${JSON.stringify(nav)} sectionId=${section.descriptor.id} order=${section.descriptor.order} bundleKey=${bundleConfig.descriptor.key}`,
  )
  if (section.descriptor.id !== 'siyuan-notes' || section.descriptor.order !== 60) throw new Error('settings.section descriptor drifted')
  if (bundleConfig.descriptor.key !== 'siyuan-notes-for-dsh') throw new Error('plugins.bundle.config key drifted')
  if (!Array.isArray(mod.inject) || !mod.inject.includes('slots') || !mod.inject.includes('inputTriggers')) {
    throw new Error(`the plugin must declare slots and inputTriggers: ${JSON.stringify(mod.inject)}`)
  }
  if (language.startsWith('zh') ? nav !== '思源笔记' : nav !== 'SiYuan Notes') throw new Error('nav label not localized')

  queue = []
  const loading = inspect(`  ${language} loading`, section.component({}))
  if (loading.nodes < 3) throw new Error('loading panel rendered nothing')

  // state, draft, busy, notice
  queue = [sampleState, sampleDraft, false, null]
  const loaded = inspect(`  ${language} loaded`, section.component({}))
  if (loaded.selects !== 1) throw new Error(`expected exactly one select, got ${loaded.selects}`)
  if (loaded.inputs !== 0) throw new Error(`the page must not offer free-form inputs, got ${loaded.inputs}`)
  if (loaded.buttons.length !== 3) throw new Error(`expected 3 buttons, got ${JSON.stringify(loaded.buttons)}`)
  if (!loaded.optionLabels.includes('收集箱 · 12 篇') && language.startsWith('zh')) {
    throw new Error(`notebook option label missing: ${JSON.stringify(loaded.optionLabels)}`)
  }
  // Only open notebooks plus the "automatic" entry may be offered.
  if (loaded.optionLabels.length !== 3) throw new Error(`closed notebook leaked into the list: ${JSON.stringify(loaded.optionLabels)}`)

  queue = [sampleState, sampleDraft, false, { kind: 'error', text: '保存失败：连不上内核' }]
  const failed = inspect(`  ${language} save-error`, section.component({}))
  if (!failed.text.some((text) => text.includes('连不上内核'))) throw new Error('error notice not rendered')

  const offline = {
    ...sampleState,
    kernel: { ok: false, notebooks: [], error: '连不上思源内核（http://127.0.0.1:6806）' },
    notebook: { ok: false, error: '读不到笔记本列表' },
    recommendation: { ok: false, error: '思源没在运行，启动后才能推荐笔记本' },
    hint: '请先启动思源笔记（D:/software/siyuan/SiYuan.exe），启动后在设置页点「重新检测」。',
  }
  queue = [offline, '', false, null]
  const down = inspect(`  ${language} kernel-down`, section.component({}))
  if (down.selects !== 1) throw new Error('select should still render (disabled) when the kernel is down')
  const startTitle = language.startsWith('zh') ? '思源笔记没有运行' : 'SiYuan is not running'
  if (!down.text.some((text) => text.includes(startTitle))) throw new Error('the "start SiYuan" banner is missing')
  if (!down.text.some((text) => text.includes(APP_PATH))) throw new Error('the found SiYuan path is missing from the banner')
  if (!down.buttons.includes(language.startsWith('zh') ? '重新检测' : 'Re-check')) {
    throw new Error('the banner must offer a re-check button')
  }

  // Running but nothing bound yet: recommend a notebook and offer one-click binding.
  const unbound = {
    ...sampleState,
    settings: { ...sampleState.settings, notebook: '' },
    overrides: [],
    notebook: { ok: false, error: '还没有绑定目标笔记本' },
    recommendation: {
      ok: true,
      id: '20261008113024-3u3eikl',
      name: '收集箱',
      reason: '最近有写入（2026-11-26）',
      candidates: [
        { id: '20261008113024-3u3eikl', name: '收集箱', reason: '最近有写入（2026-11-26）' },
        { id: '20261008112659-ngh7jkq', name: '学习', reason: '名字像笔记库' },
      ],
    },
    hint: '还没绑定笔记本：推荐「收集箱」（最近有写入（2026-11-26）），点下面的按钮就能绑上。',
  }
  queue = [unbound, '', false, null]
  const recommended = inspect(`  ${language} unbound`, section.component({}))
  const bindTop = language.startsWith('zh') ? '绑定这本' : 'Bind this notebook'
  const bindOne = language.startsWith('zh') ? '绑定' : 'Bind'
  if (!recommended.buttons.includes(bindTop)) throw new Error(`recommendation bind button missing: ${JSON.stringify(recommended.buttons)}`)
  if (!recommended.buttons.includes(bindOne)) throw new Error(`candidate bind button missing: ${JSON.stringify(recommended.buttons)}`)
  if (!recommended.text.some((text) => text.includes('学习'))) throw new Error('the secondary candidates are not rendered')
  if (!recommended.text.some((text) => text.includes('最近有写入'))) throw new Error('the recommendation reason is not rendered')
  // A bound notebook must hide the recommendation card entirely.
  if (loaded.text.some((text) => text.includes(bindTop))) throw new Error('recommendation card leaked into the bound state')

  if (language.startsWith('zh')) {
    // The `@` source: the composer pipeline is a declared dependency, so the
    // facade hands `inputTriggers` back on ctx.
    const sources = []
    const triggerCtx = {
      slots: { inject(name, fn) { fn() }, register() { return () => {} } },
      inputTriggers: {
        registerSource(source) {
          sources.push(source)
          return () => {}
        },
      },
      effect(run) {
        run()
      },
    }
    mod.apply(triggerCtx)
    if (sources.length !== 1) throw new Error(`expected exactly one @ source, got ${sources.length}`)
    const source = sources[0]
    if (source.trigger !== '@' || source.name !== 'siyuan-notes') throw new Error('@ source identity drifted')
    if (source.order !== -20 || source.showGroupTitle !== false) throw new Error('@ source placement drifted')

    const calls = []
    globalThis.fetch = async (url) => {
      calls.push(String(url))
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            notes: [
              { id: '20261126102203-5k37xoj', title: '英语基础语法学习笔记', notebook: '收集箱', updated: '2026-11-26', path: '/英语' },
              { id: '20261010064830-ldsr8s5', title: '周度总结', notebook: '', updated: '', path: '/周报' },
            ],
          }
        },
      }
    }
    const rows = await source.candidates({ sessionId: 's1' }, { query: '语法', signal: new AbortController().signal })
    if (calls[0] !== '/api/siyuan-notes/notes?q=%E8%AF%AD%E6%B3%95&limit=20') {
      throw new Error(`candidate request drifted: ${calls[0]}`)
    }
    if (rows.length !== 2) throw new Error('candidate rows dropped')
    if (rows[0].label !== '英语基础语法学习笔记' || rows[0].description !== '收集箱') {
      throw new Error(`candidate row drifted: ${JSON.stringify(rows[0])}`)
    }
    if (rows[0].icon !== 'file' || rows[0].section !== '思源笔记') throw new Error('candidate presentation drifted')
    if (rows[1].description !== undefined) throw new Error('empty metadata must be omitted, not rendered as a bare separator')

    const picked = source.onPick({ candidate: rows[0] })
    const insert = picked && picked.insert
    if (!insert || insert.source !== 'siyuan-notes') throw new Error('onPick did not produce a reference insert')
    if (insert.label !== '英语基础语法学习笔记' || insert.clipboardText !== '@英语基础语法学习笔记') {
      throw new Error(`chip projection drifted: ${JSON.stringify(insert)}`)
    }
    if (insert.appearance !== undefined) throw new Error('appearance must stay undefined: the enum has no SiYuan value')
    if (source.codec.clipboardText(insert.ref) !== insert.clipboardText) throw new Error('codec.clipboardText disagrees with the chip')
    const serialized = await source.codec.serialize(insert.ref, new AbortController().signal)
    if (serialized !== '@思源笔记《英语基础语法学习笔记》(id: 20261126102203-5k37xoj)') {
      throw new Error(`serialized form drifted: ${serialized}`)
    }
    if (/[\r\n]/.test(serialized)) throw new Error('the model-visible reference must stay on one line')
    // A title containing '#' must survive the ref round-trip.
    const tricky = source.codec.clipboardText(`siyuan:20261126102203-5k37xoj#${encodeURIComponent('C# 入门')}`)
    if (tricky !== '@C# 入门') throw new Error(`ref parsing broke on '#': ${tricky}`)
    // Folder browsing: `@/` walks the document tree one level at a time.
    const browsed = []
    globalThis.fetch = async (url) => {
      browsed.push(String(url))
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            folders: [{ name: '客户使用材料', path: '/工作/工作知识总结/客户使用材料', count: 2 }],
            notes: [{ id: 'doc-3', title: '常见问题Q&A', notebook: '工作', updated: '2026-11-30', path: '/工作知识总结/常见问题Q&A' }],
          }
        },
      }
    }
    // `@` itself opens the tree at its root, so the first screen is the
    // notebooks; documents sit inside a level, where a click inserts.
    const rootRows = await source.candidates({ sessionId: 's1' }, { query: '', signal: new AbortController().signal })
    const rootUrl = `/api/siyuan-notes/notes?path=${encodeURIComponent('/')}&q=&limit=20`
    if (browsed[0] !== rootUrl) throw new Error(`root browse request drifted: ${browsed[0]}`)
    if (rootRows.length !== 2) throw new Error(`root browse rows drifted: ${rootRows.length}`)
    if (rootRows[0].name !== '客户使用材料/' || rootRows[0].drill !== true || rootRows[0].icon !== 'folder') {
      throw new Error(`notebook row is not a drill row: ${JSON.stringify(rootRows[0])}`)
    }
    if (rootRows[1].drill !== undefined) throw new Error('root documents must stay click-to-insert')
    if (source.header({ sessionId: 's1' }, { query: '' }) !== undefined) {
      throw new Error('the root level needs no breadcrumb')
    }

    const level = await source.candidates({ sessionId: 's1' }, { query: '工作/工作知识总结/', signal: new AbortController().signal })
    const expectedUrl = `/api/siyuan-notes/notes?path=${encodeURIComponent('/工作/工作知识总结/')}&q=&limit=20`
    if (browsed[1] !== expectedUrl) throw new Error(`browse request drifted: ${browsed[1]}`)
    if (level.length !== 2) throw new Error('browse rows dropped')
    if (level[0].name !== '客户使用材料/' || level[0].drill !== true) throw new Error('folder row is not drill-only')
    if (level[0].description !== '2 篇') throw new Error(`folder size drifted: ${level[0].description}`)
    if (level[1].description !== '工作 · 工作知识总结') throw new Error(`document location drifted: ${level[1].description}`)
    if (level[1].drill !== undefined) throw new Error('documents must not offer drilling')

    // Both the settling pick and Tab descend: folders carry no document id.
    const descended = source.onPick({ candidate: level[0], action: 'drill' })
    if (!descended || descended.continue !== true || descended.text !== '@工作/工作知识总结/客户使用材料/') {
      throw new Error(`folder pick drifted: ${JSON.stringify(descended)}`)
    }
    const settled = source.onPick({ candidate: level[0], action: 'pick' })
    if (settled.text !== descended.text) throw new Error('the settling pick on a folder must descend too')

    // A document with sub-documents arrives as one merged row: referencable on
    // Enter, drillable on Tab.
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          folders: [],
          notes: [{ id: 'doc-4', title: '客户使用材料', notebook: '工作', updated: '2026-11-29', path: '/工作知识总结/客户使用材料', children: 2 }],
        }
      },
    })
    const mergedRows = await source.candidates({ sessionId: 's1' }, { query: '工作/工作知识总结/', signal: new AbortController().signal })
    if (mergedRows.length !== 1) throw new Error('the merged document stemmed into two rows')
    const mergedRow = mergedRows[0]
    if (mergedRow.drill !== true) throw new Error('a document with children must offer drilling')
    if (mergedRow.description !== '工作 · 工作知识总结 · 2 篇') throw new Error(`merged row description drifted: ${mergedRow.description}`)
    const mergedPick = source.onPick({ candidate: mergedRow, action: 'pick' })
    if (!mergedPick || !mergedPick.insert || mergedPick.insert.label !== '客户使用材料') {
      throw new Error(`merged row must still insert a reference: ${JSON.stringify(mergedPick)}`)
    }
    const mergedDrill = source.onPick({ candidate: mergedRow, action: 'drill' })
    if (!mergedDrill || mergedDrill.continue !== true || mergedDrill.text !== '@工作/工作知识总结/客户使用材料/') {
      throw new Error(`merged row drill drifted: ${JSON.stringify(mergedDrill)}`)
    }

    // A notebook row carries its id, so a click cites the notebook itself
    // while Tab still descends into it.
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, folders: [{ id: 'box-study', name: '学习', path: '/学习', count: 406 }], notes: [] }
      },
    })
    const notebookRows = await source.candidates({ sessionId: 's1' }, { query: '', signal: new AbortController().signal })
    const notebookRow = notebookRows[0]
    if (notebookRow.drill !== true) throw new Error('a notebook row must keep the drill affordance')
    const notebookPick = source.onPick({ candidate: notebookRow, action: 'pick' })
    const notebookInsert = notebookPick && notebookPick.insert
    if (!notebookInsert) throw new Error(`a notebook click must insert a reference: ${JSON.stringify(notebookPick)}`)
    if (notebookInsert.label !== '学习' || notebookInsert.clipboardText !== '@学习') {
      throw new Error(`notebook chip drifted: ${JSON.stringify(notebookInsert)}`)
    }
    if (notebookInsert.ref !== 'siyuan:notebook:box-study#%E5%AD%A6%E4%B9%A0') {
      throw new Error(`notebook ref drifted: ${notebookInsert.ref}`)
    }
    if (source.codec.clipboardText(notebookInsert.ref) !== '@学习') {
      throw new Error('the notebook chip must round-trip through the codec')
    }
    const notebookSerialized = await source.codec.serialize(notebookInsert.ref, new AbortController().signal)
    if (notebookSerialized !== '@思源笔记本《学习》(notebook: box-study)') {
      throw new Error(`notebook serialization drifted: ${notebookSerialized}`)
    }
    const notebookDrill = source.onPick({ candidate: notebookRow, action: 'drill' })
    if (!notebookDrill || notebookDrill.text !== '@学习/' || notebookDrill.continue !== true) {
      throw new Error(`notebook drill drifted: ${JSON.stringify(notebookDrill)}`)
    }

    // The header is the way back: the root crumb, then each settled step.
    const header = source.header({ sessionId: 's1' }, { query: '工作/工作知识总结/客户', drilled: true })
    if (!header || header.length !== 3) throw new Error(`breadcrumb drifted: ${JSON.stringify(header)}`)
    if (header[0].label !== '全部笔记' || header[0].value !== '{"kind":"folder","path":"/"}') throw new Error('root crumb drifted')
    if (header[1].label !== '工作' || header[2].label !== '工作知识总结') throw new Error('crumb labels drifted')
    if (header[2].current !== true) throw new Error('the last crumb must mark the current level')
    if (source.header({ sessionId: 's1' }, { query: '工作', drilled: false }) !== undefined) {
      throw new Error('a title search must not carry a breadcrumb')
    }
    const rootPick = source.onPick({ candidate: { name: '全部笔记', value: header[0].value }, action: 'drill' })
    if (!rootPick || rootPick.text !== '@' || rootPick.continue !== true) {
      throw new Error(`root crumb pick drifted: ${JSON.stringify(rootPick)}`)
    }

    // A shell without the composer pipeline must still get the settings page.
    mod.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } }, inject() {} })
  }
}

console.log('client.js OK')
