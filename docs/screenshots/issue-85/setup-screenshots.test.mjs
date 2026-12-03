import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readme = new URL('./README.md', import.meta.url)
// 2026-12-03 起这组对比图从 docs/screenshots/current/ 原样移到本目录（current/ 换成了 v1.0.27 新界面）
const before = 'before-v1.0.24/16-setup.png'
const after = 'after-v1.0.24/16-setup.png'

test('初始化页的验收表按改前、改后顺序链接两张 1440×900 PNG', () => {
  const row = readFileSync(readme, 'utf8').split(/\r?\n/).find((line) => line.startsWith('| /setup |'))
  assert.ok(row, '验收表缺少 /setup')
  const links = [...row.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1])
  assert.deepEqual(links, [before, after])

  for (const link of links) {
    const png = readFileSync(new URL(link, readme))
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', link)
    assert.equal(png.toString('ascii', 12, 16), 'IHDR', link)
    assert.equal(png.readUInt32BE(16), 1440, link)
    assert.equal(png.readUInt32BE(20), 900, link)
  }
})
