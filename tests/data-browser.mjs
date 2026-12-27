// Run against the built UI with a throwaway content repository, never the configured library.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { parse } from 'yaml'
import { answerConfirmation } from './confirm-helper.mjs'
import { studio } from '../server/index.mjs'

const temp = await realpath(tmpdir())
const dir = await mkdtemp(join(temp, 'shirone-data-ui-'))
const root = join(dir, 'fixture')
const friends = join(root, 'data', 'friends.ts')
const compass = join(root, 'data', 'compass.ts')
const skillFile = join(root, 'data', 'skills.ts')
const skillConfig = join(root, 'config', 'skills.yaml')
const profileFile = join(root, 'config', 'profile.yaml')
const skills = `export const skillsData = [
  {name: '浏览器调试', category: 'frontend', level: 'advanced'},
];
`
const skillSettings = 'enable: true\ntitle: 技能树\ncategories:\n  - key: frontend\n    label: 前端开发\n'
const profile = 'name: Test\nbio: 初始资料\n'
const original = `// Friend declarations precede the editable array.
export interface FriendItem {
  id: number; title: string; imgurl: string; desc: string; siteurl: string; tags: string[];
}
export const friendsData: FriendItem[] = [
  {id: 1, title: '松间笔记', imgurl: '/images/pine.png', desc: '旧的简介', siteurl: 'https://pine.example.org/', tags: ['技术']},
  {id: 3, title: '湖畔随笔', imgurl: '/images/lake.png', desc: '水边的故事', siteurl: 'https://lake.example.org/', tags: ['随记']},
];
`
const navigation = `export interface CompassEntry {
  label: string; href: string; note?: string; icon?: string; image?: string;
}
export interface CompassShelf {
  key: string; name: string; icon?: string; blurb?: string; entries: CompassEntry[];
}
export const compassData: CompassShelf[] = [
  {key: 'docs', name: '文档', entries: [{label: '旧文档', href: 'https://docs.example.org/', note: '保留这条备注'}]},
];
`
const errors = []
const writes = []
let browser, app
try {
  await mkdir(join(root, 'config'), { recursive:true })
  await mkdir(join(root, 'content', 'posts'), { recursive:true })
  await mkdir(join(root, 'data'), { recursive:true })
  await writeFile(join(root, 'shirone.content.json'), '{"theme":"shirone"}')
  await writeFile(join(root, 'config', 'site.yaml'), 'title: Sample\nsite: https://example.org/\nlang: zh_CN\n')
  await writeFile(friends, original)
  await writeFile(compass, navigation)
  await writeFile(skillFile, skills)
  await writeFile(skillConfig, skillSettings)
  await writeFile(profileFile, profile)
  await writeFile(join(root,'config','announcement.yaml'), 'title: Test\n')
  app = await studio(root, join(dir, 'trash'))
  await new Promise((done, fail) => app.once('error', fail).listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${app.address().port}`
  browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || 'msedge' })
  const page = await browser.newPage({ viewport:{ width:1360, height:900 } })
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  // Never load example avatars or navigate outside the temporary server.
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  page.on('request', req => {
    if (req.method() === 'POST') writes.push(new URL(req.url()).pathname)
  })
  const button = (name, scope=page) => scope.getByRole('button', { name, exact:true })
  const dialog = page.locator('dialog.entity-dialog[open]')
  const field = name => dialog.getByLabel(name, { exact:true })
  const rows = page.locator('.entity-row')
  const row = title => rows.filter({ hasText:title })
  const nav = name => page.locator(`.nav-item[title="${name}"]`)
  const action = (title, name) => button(name, row(title))
  async function confirm(control, accept) {
    await control.click()
    return answerConfirmation(page, accept ? 'accept' : 'cancel', accept ? undefined : control)
  }
  const skillSwitch = page.getByRole('switch', {name:'技能图谱',exact:true})
  const switchState = enabled => page.getByRole('switch', {name:'技能图谱',exact:true,checked:enabled}).waitFor()
  async function toggleSkills(enabled) {
    await switchState(!enabled)
    const start = writes.length
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method()==='POST' && new URL(r.url()).pathname==='/api/page-switches'),
      confirm(skillSwitch, true),
    ])
    assert.ok(response.ok(), `Setting page switch failed: ${await response.text()}`)
    const result = await response.json()
    assert.equal(result.kind,'skills')
    assert.equal(result.enabled,enabled)
    await switchState(enabled)
    assert.deepEqual(writes.slice(start), ['/api/page-switches'])
    assert.deepEqual(parse(await readFile(skillConfig,'utf8')), {...parse(skillSettings), enable:enabled})
  }
  async function apply() {
    await button('应用', dialog).click()
    await dialog.waitFor({ state:'hidden' })
  }
  async function save() {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/data'),
      button('保存更改').click(),
    ])
    assert.ok(response.ok(), `Saving data failed: ${await response.text()}`)
    await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === '保存更改' && !b.disabled))
  }
  async function noOverflow() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile page overflow')
    if (await dialog.isVisible()) {
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), 'Mobile dialog overflow')
    }
  }
  async function openData() {
    await page.goto(origin)
    if (page.viewportSize().width <= 840) await button('切换侧栏').click()
    await nav('页面数据').click()
    await row('松间笔记').waitFor()
  }

  await openData()
  assert.equal(await rows.count(), 2)
  await button('新增友链').click()
  const newId = Number(await field('编号').inputValue())
  assert.ok(Number.isSafeInteger(newId) && newId>0 && ![1,3].includes(newId), 'Generated friend ID collides after a deletion')
  await field('名称').fill('远山博客')
  await field('站点地址').fill('https://mountain.example.org/')
  await field('头像地址').fill('https://mountain.example.org/profile.png')
  await field('简介').fill('我喜欢 "山" 与水。')
  await field('标签').fill('随笔，摄影,旅行')
  await apply()
  await row('远山博客').waitFor()
  assert.equal(await readFile(friends,'utf8'), original, 'Applying a dialog must not write the file')
  await button('站点罗盘').click()
  await page.getByRole('alertdialog').waitFor()
  await page.keyboard.press('Control+s')
  assert.match(await answerConfirmation(page,'cancel',button('站点罗盘')), /未保存/)
  assert.match(await confirm(nav('文章'), false), /未保存/)
  await row('远山博客').waitFor()
  assert.deepEqual(writes, [])

  // Reorder independent of whether the new row was inserted at the start or end.
  await action('湖畔随笔', '上移').click()
  const afterMove = await rows.allTextContents()
  assert.ok(afterMove.findIndex(t => t.includes('湖畔随笔')) < afterMove.findIndex(t => t.includes('松间笔记')))
  await save()
  const added = await readFile(friends,'utf8')
  assert.match(added, /export interface FriendItem/)
  assert.ok(added.includes('远山博客') && added.indexOf('湖畔随笔') < added.indexOf('松间笔记'))
  await openData()
  await action('远山博客', '编辑').click()
  assert.equal(Number(await field('编号').inputValue()), newId)
  assert.equal(await field('简介').inputValue(), '我喜欢 "山" 与水。')
  assert.deepEqual((await field('标签').inputValue()).split(/\s*[,，]\s*/), ['随笔','摄影','旅行'])
  await field('名称').fill('远山新记')
  await apply()
  await row('远山新记').waitFor()
  await confirm(button('撤销更改'), true)
  await row('远山博客').waitFor()
  assert.equal(await readFile(friends,'utf8'), added)
  await action('远山博客', '编辑').click()
  await field('名称').fill('远山新记')
  await apply()
  assert.match(await confirm(action('湖畔随笔','删除'), false), /湖畔随笔/)
  await row('湖畔随笔').waitFor()
  await confirm(action('湖畔随笔','删除'), true)
  await row('湖畔随笔').waitFor({state:'detached'})
  await save()
  const finalFriends = await readFile(friends,'utf8')
  assert.match(finalFriends, /远山新记/)
  assert.doesNotMatch(finalFriends, /湖畔随笔|远山博客/)
  assert.equal(await readFile(compass,'utf8'), navigation)

  await page.setViewportSize({width:375,height:812})
  await noOverflow()
  // Escape must dismiss only the top dialog. Abandoning the form must not
  // discard a different, already applied change waiting in the list.
  await action('松间笔记','编辑').click()
  await field('名称').fill('列表暂存的名称')
  await apply()
  await action('远山新记','编辑').click()
  await field('名称').fill('未应用的友链名称')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').waitFor()
  assert.equal(await dialog.count(),1)
  await page.keyboard.press('Control+s')
  assert.match(await answerConfirmation(page,'escape',field('名称')), /放弃|未应用/)
  assert.equal(await field('名称').inputValue(),'未应用的友链名称')
  await page.keyboard.press('Escape')
  await answerConfirmation(page,'accept')
  await dialog.waitFor({state:'hidden'})
  await row('远山新记').waitFor()
  await row('列表暂存的名称').waitFor()
  assert.equal(await row('未应用的友链名称').count(),0)
  assert.equal(writes.length,2,'Confirming discard must not save the page')
  assert.equal(await readFile(friends,'utf8'),finalFriends)
  await confirm(button('撤销更改'),true)
  await row('松间笔记').waitFor()
  await button('站点罗盘').click()
  await row('文档').waitFor()
  await button('新增分组').click()
  await field('标识').fill('daily')
  await field('名称').fill('常用工具')
  const links = [['时钟','https://clock.example.org/'],['日历','https://calendar.example.org/events?lang=zh&year=2026']]
  for (const [name,url] of links) {
    await button('添加导航',dialog).click()
    await field('链接名称').last().fill(name)
    await field('链接地址').last().fill(url)
  }
  await noOverflow()
  await apply()
  await row('常用工具').waitFor()
  await noOverflow()
  await save()
  const saved = await readFile(compass,'utf8')
  assert.ok(saved.includes('保留这条备注') && saved.includes('常用工具'))
  assert.equal(await readFile(friends,'utf8'), finalFriends)
  await openData()
  await button('站点罗盘').click()
  await action('常用工具','编辑').click()
  assert.equal(await field('标识').inputValue(),'daily')
  assert.equal(await field('链接名称').count(),2)
  for (const [i,[name,url]] of links.entries()) {
    assert.equal(await field('链接名称').nth(i).inputValue(),name)
    assert.equal(await field('链接地址').nth(i).inputValue(),url)
  }
  await noOverflow()
  assert.deepEqual(writes, ['/api/data','/api/data','/api/data'])
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})

  // Page visibility is a separate write. Editing an item must not switch on its page.
  await button('技能图谱').click()
  await switchState(true)
  await action('浏览器调试','编辑').click()
  await field('名称').fill('前端调试')
  await apply()
  await row('前端调试').waitFor()
  await noOverflow()
  await confirm(skillSwitch, false)
  await switchState(true)
  assert.equal(writes.length,3,'Cancelling the toggle must not save the configuration or data')
  assert.equal(await readFile(skillConfig,'utf8'),skillSettings)
  await toggleSkills(false)
  const disabledConfig = await readFile(skillConfig,'utf8')
  await row('前端调试').waitFor()
  assert.equal(await readFile(skillFile,'utf8'),skills)
  assert.match(await confirm(button('友情链接'),false),/未保存/)
  await save()
  assert.match(await readFile(skillFile,'utf8'),/前端调试/)
  assert.equal(await readFile(skillConfig,'utf8'),disabledConfig)
  await switchState(false)
  await noOverflow()

  // The settings panel sees the data panel's change, but must not save a pending profile edit.
  await page.setViewportSize({width:1360,height:900})
  await nav('站点设置').click()
  await switchState(false)
  const nickname = page.getByLabel('昵称')
  await nickname.fill('待保存的作者名')
  await toggleSkills(true)
  assert.equal(await nickname.inputValue(),'待保存的作者名')
  assert.equal(await readFile(profileFile,'utf8'),profile)
  assert.match(await confirm(nav('页面数据'),false),/未保存/)
  await button('保存个人资料').click()
  await page.getByText('个人资料已保存',{exact:true}).waitFor()
  assert.equal(parse(await readFile(profileFile,'utf8')).name,'待保存的作者名')
  await nav('页面数据').click()
  await button('技能图谱').click()
  await switchState(true)
  await row('前端调试').waitFor()
  assert.deepEqual(writes.slice(3), ['/api/page-switches','/api/data','/api/page-switches','/api/settings'])
  assert.deepEqual(errors, [])
  console.log('Data UI OK: friend IDs, tags, sort, apply, guards, undo, edit, deletion, nested compass links, mobile, independent page switches and draft preservation')
} finally {
  await browser?.close()
  app?.close()
  if (dirname(dir) === temp && resolve(dir) === await realpath(dir)) await rm(dir, {recursive:true,force:true})
}
