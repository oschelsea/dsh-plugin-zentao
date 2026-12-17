/** 插件要能单独装进官方 dsh：不依赖仓库里的其他包，声明的文件也都在。 */
import assert from 'node:assert/strict'
import { access, readFile, readdir } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { dshHomeDir } from '../dist/host.js'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')
const manifest = JSON.parse(await read('package.json'))

test('没有运行时依赖，也没有安装脚本', () => {
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.peerDependencies, undefined)
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare']) {
    assert.equal(manifest.scripts[name], undefined, name)
  }
})

test('宿主代码只引用自己的文件和 Node 内置模块', async () => {
  const files = (await readdir(new URL('dist/', root))).filter(name => name.endsWith('.js') && name !== 'client.js')
  assert.ok(files.includes('index.js'))
  for (const file of files) {
    const code = await read(`dist/${file}`)
    for (const [, target] of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.ok(target.startsWith('./') || isBuiltin(target), `${file} 引用了 ${target}`)
    }
  }
})

test('dsh 读取的声明和文件对得上', async () => {
  assert.match(await read(manifest.dsh.bundle.patch), new RegExp(`name: '${manifest.name}'`))
  assert.ok((await read('dist/client.js')).includes(`id: '${manifest.name}'`))
  assert.match(await read(manifest.icon), /^<svg /)
  for (const language of ['en', 'zh']) {
    const { meta } = JSON.parse(await read(`dist/locale/${language}.json`))
    assert.ok(meta.title && meta.description, language)
  }
})

// 有人会手工拼一个目录来安装，只复制这三样。声明指向的文件缺了，dsh 会报「包元信息错误」
test('只要 dist、package.json 和 cordis.patch.yml 就是完整的插件', async () => {
  const targets = [manifest.main, manifest.types, manifest.icon, manifest.dsh.bundle.patch, ...Object.values(manifest.exports)]
  for (const target of targets) {
    assert.match(target, /^\.\/(dist\/|package\.json$|cordis\.patch\.yml$)/, target)
    await access(new URL(target.replace('*', 'en'), root))
  }
})

test('数据目录和 dsh 的规则一致', t => {
  const before = process.env.DSH_HOME
  t.after(() => {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
  })
  const cases = [
    ['', join(homedir(), '.dsh')],
    ['  ', join(homedir(), '.dsh')],
    ['~', homedir()],
    ['~/other', join(homedir(), 'other')],
    ['~alice/x', '~alice/x'],
    ['D:/dsh', 'D:/dsh']
  ]
  for (const [value, expected] of cases) {
    process.env.DSH_HOME = value
    assert.equal(dshHomeDir(), expected, value)
  }
})
