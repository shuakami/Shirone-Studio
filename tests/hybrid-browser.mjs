// Exercise real HTTP routing and session cookies. Only the GitHub provider is simulated.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createStudio } from '../server/start.mjs'

const base = await realpath(tmpdir())
const dir = await mkdtemp(join(base,'shirone-hybrid-'))
const root = join(dir,'local')
const path = 'content/posts/same.md'
const repo = {fullName:'demo/notes',defaultBranch:'main',writable:true,private:true}
let remote = {path,meta:{title:'云端手记',published:'2024-03-03'},body:'远端初稿',revision:'remote-1'}
let browser, app
const errors = []
const host = '127.0.0.1'
try {
  await mkdir(join(root,'content/posts'),{recursive:true})
  await writeFile(join(root,'shirone.content.json'),'{"theme":"shirone"}')
  await writeFile(join(root,path),'---\ntitle: 本地手记\npublished: 2024-03-03\n---\n本机初稿')
  await writeFile(join(root,'content/posts/other.md'),'---\ntitle: 四月手记\npublished: 2024-04-01\n---\n四月')
  const reservation = createServer().listen(0,host)
  await once(reservation,'listening')
  const port = reservation.address().port
  const origin = `http://${host}:${port}`
  await new Promise(done=>reservation.close(done))
  app = await createStudio({
    PORT:String(port),STUDIO_MODE:'hybrid',SHIRONE_CONTENT_DIR:root,PUBLIC_URL:origin,
    GITHUB_CLIENT_ID:'test-client',GITHUB_CLIENT_SECRET:'test-secret',GITHUB_APP_SLUG:'test-app'
  },{
    trash:join(dir,'trash'),
    fetchImpl:async()=>Response.json({access_token:'mock-token'}),
    client:()=>({
      profile:async()=>({login:'tester',id:1}),
      repos:async()=>({repos:[repo],hasMore:false}),
      branches:async()=>({branches:['main'],hasMore:false}),
      connect:async(fullName,branch)=>({
        fullName,branch,writable:true,
        library:async()=>({repo:fullName,zone:'Asia/Shanghai',branch,entries:[remote]}),
        save:async value=>{
          assert.equal(fullName,repo.fullName)
          assert.equal(branch,'main')
          assert.equal(value.path,path)
          assert.equal(value.revision,remote.revision)
          remote = {...value,meta:{...remote.meta,...value.meta},revision:'remote-2'}
          return remote
        }
      })
    })
  })
  app.listen(port,host)
  await once(app,'listening')
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'})
  const page = await browser.newPage({viewport:{width:1360,height:900}})
  page.setDefaultTimeout(6500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(origin+'/auth/github',async route=>{
    const response = await route.fetch({maxRedirects:0})
    const auth = new URL(response.headers().location)
    assert.equal(auth.origin,'https://github.com')
    assert.equal(auth.searchParams.get('redirect_uri'),origin+'/auth/callback')
    const location = origin+'/auth/callback?code=demo&state='+encodeURIComponent(auth.searchParams.get('state'))
    await route.fulfill({response,headers:{...response.headers(),location}})
  })
  const click = name=>page.getByRole('button',{name,exact:true}).click()
  const body = page.getByLabel('正文',{exact:true})
  const recent = page.locator('.ov-recent .ov-entry')
  const open = async title=>{
    await recent.filter({hasText:title}).click()
    await click('源码')
  }
  await page.goto(origin)
  await click('本地内容库')
  await page.getByLabel('发文趋势时间范围').selectOption('2024')
  assert.equal(await recent.count(),2)
  await click('2024-03，1 篇文章')
  assert.equal(await recent.count(),1)
  await open('本地手记')
  assert.equal(await body.inputValue(),'本机初稿')
  await body.fill('本机改稿')
  await click('保存')
  await page.getByText('已保存到本地',{exact:true}).waitFor()
  assert.equal(remote.body,'远端初稿')
  await click('切换模式')
  await click('GitHub 仓库')
  await page.getByRole('link',{name:'使用 GitHub 登录'}).click()
  await page.getByText(repo.fullName,{exact:true}).click()
  await page.getByLabel('选择分支').selectOption('main')
  await click('打开工作台')
  await open('云端手记')
  assert.equal(await body.inputValue(),'远端初稿')
  await body.fill('远端改稿')
  await click('保存并提交')
  await page.getByText('已提交到 main',{exact:true}).waitFor()
  assert.equal(remote.body,'远端改稿')
  assert.match(await readFile(join(root,path),'utf8'),/本机改稿/)
  await click('切换模式')
  await click('本地内容库')
  await open('本地手记')
  assert.equal((await body.inputValue()).trim(),'本机改稿')
  await click('切换模式')
  await click('GitHub 仓库')
  await open('云端手记')
  assert.equal(await body.inputValue(),'远端改稿')
  assert.deepEqual(errors,[])
  console.log('Hybrid OK: monthly filter, login callback, local and GitHub edits stay isolated across switches')
} finally {
  await browser?.close()
  app?.close()
  if (dirname(dir)===base && resolve(dir)===await realpath(dir)) await rm(dir,{recursive:true,force:true})
}
