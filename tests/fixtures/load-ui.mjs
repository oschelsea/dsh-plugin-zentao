import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

/** 客户端脚本是合并好的一个文件，用和 dsh 一样的方式执行，再取出全局的 MycoZentao。 */
export function loadUi() {
  const loaded = []
  const before = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: plugin => loaded.push(plugin) } }
  try {
    const file = new URL('../../dist/client.js', import.meta.url)
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: 'client.js' })
  } finally {
    if (before) globalThis.window = before
    else delete globalThis.window
  }
  assert.deepEqual(
    loaded.map(plugin => plugin.id),
    ['dsh-plugin-zentao']
  )
  return globalThis.MycoZentao
}
