// Isolated browser regression: build in memory, intercept every URL, no real accounts, Git or HTTP server.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { answerConfirmation } from './confirm-helper.mjs'

const bundle = await build({logLevel:'error',build:{write:false}})
const assets = new Map(bundle.output.map(file=>['/'+file.fileName,file.type==='chunk'?file.code:file.source]))
for (const name of ['mark.svg','ridge.svg']) assets.set('/'+name,await readFile(new URL('../public/'+name,import.meta.url)))
const types = {'.html':'text/html;charset=utf-8','.css':'text/css;charset=utf-8','.js':'text/javascript;charset=utf-8','.woff2':'font/woff2','.svg':'image/svg+xml'}
const origin = 'https://studio.example.test'
const fullName = 'demo/Notebook'
const branch = 'drafts/notes'
const installUrl = 'https://github.com/apps/studio/installations/new'
const author = {login:'writer',id:42}
const workspaces = new Map()
const visibility = new Map()
const skill = {name:'浏览器调试',category:'frontend',level:'advanced'}
const calls = []
const errors = []
let user = null, local = false, expire = 0, hybrid = false, configured = false
let holdSave
const article = {path:'content/posts/first.md',body:'第一段',meta:{title:'第一篇',published:'2026-01-01'},revision:'sha-1'}
const media = {path:'public/images/lake.png',url:'/images/lake.png',size:55,mtime:20}
const profile = {path:'config/profile.yaml',fields:{name:'Demo',bio:'',avatar:''},revision:'one'}
const friends = {kind:'friends',revision:'list-v1',items:[{id:1,title:'月下',desc:'阅读',siteurl:'https://blog.example.org',imgurl:'/images/lake.png',tags:['博客']}]}
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'})
try {
  const context = await browser.newContext({viewport:{width:1360,height:900},serviceWorkers:'block'})
  context.setDefaultTimeout(6000)
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)))
  await context.route('**/*',async route=>{
    const req = route.request()
    const url = new URL(req.url())
    const source = url.pathname.match(/^\/api\/(local|github)\//)?.[1]
    const path = url.pathname==='/'?'/index.html':url.pathname.replace(/^\/api\/(local|github)\//,'/api/')
    const isLocal = hybrid ? source==='local' : local
    const json = (value,status=200)=>route.fulfill({status,json:value})
    try {
      assert.equal(url.origin,origin)
      if (assets.has(path)) return route.fulfill({contentType:types[extname(path)],body:Buffer.from(assets.get(path))})
      if (path==='/favicon.ico') return route.fulfill({status:204})
      if (path==='/auth/github') {
        user=author
        return route.fulfill({contentType:'text/html',body:`<script>location.replace("/${hybrid?'?source=github':''}")</script>`})
      }
      const id = req.headers()['x-shirone-workspace']
      const workspace = workspaces.get(id)
      const param = key=>url.searchParams.get(key)
      const body = req.headers()['content-type']?.includes('application/json') ? req.postDataJSON() : null
      calls.push({path,id,source,body,url,method:req.method()})
      if (hybrid && !source && path==='/api/session') return json({mode:'hybrid',github:configured})
      assert.equal(!!source,hybrid,'unexpected API prefix: '+url.pathname)
      if (isLocal) assert.equal(id,undefined,'GitHub ID must not reach local routes')
      if (path==='/api/image') {
        if (isLocal) assert.equal(param('workspace'),null)
        else assert.ok(workspaces.has(param('workspace')))
        assert.equal(param('path'),media.path)
        return route.fulfill({contentType:'image/svg+xml',body:assets.get('/mark.svg')})
      }
      assert.equal(req.headers()['x-shirone-studio'],'local')
      if (path==='/api/session') return json(isLocal?{mode:'local'}:{mode:'github',scope:'app',installUrl,user,workspace:workspace??null})
      if (path==='/api/repos') {
        const second=param('page')==='2'
        const repos = second ? [{fullName:'demo/ReadOnly',defaultBranch:'main',writable:false,private:false}]
          : [{fullName,defaultBranch:'main',writable:true,private:true}]
        return json({repos,hasMore:!second})
      }
      if (path==='/api/branches') {
        const more = param('repo')===fullName && param('page')==='1'
        return json({branches:param('page')==='1'?['main']:[branch],hasMore:more})
      }
      if (path==='/api/connect') {
        const next = {id:'tab-'+(workspaces.size+1),fullName:body.fullName,branch:body.branch,writable:body.fullName===fullName}
        workspaces.set(next.id,next)
        visibility.set(next.id,{kind:'skills',enabled:true,revision:'page-1'})
        return json(next)
      }
      if (path==='/api/logout') {user=null;return json({ok:true})}
      if (!isLocal) assert.ok(workspace,'missing workspace header: '+path)
      else assert.equal(id,undefined)
      if (expire) {
        const status=expire
        expire=0
        if(status===401) user=null
        return json({error:'请重新连接'},status)
      }
      if (path==='/api/library') return json({entries:[article],repo:'Notebook',branch:workspace?.branch||'main',zone:'Asia/Shanghai'})
      if (req.method()==='POST' && !isLocal) assert.ok(workspace?.writable,'unexpected write')
      if (path==='/api/git' && isLocal) return json({head:'a123456',branch:'main',changes:[],remote:'',url:'',blocked:'',ahead:0,behind:0,version:'v1',outgoing:[]})
      if (path==='/api/save' && holdSave) await holdSave
      if (path==='/api/media') return json(req.method()==='POST'?media:hybrid?[media]:[])
      if (path==='/api/settings') return json(body?{...body,revision:'two'}:[profile])
      if (path==='/api/page-switches') {
        const current=visibility.get(id)
        assert.ok(current,'Missing workspace page configuration')
        if (req.method()==='GET') return json([current])
        assert.equal(req.method(),'POST')
        if (body.revision!==current.revision) return json({error:'配置已更新，请刷新开关。'},409)
        assert.deepEqual(body,{kind:'skills',enabled:!current.enabled,revision:current.revision})
        const next={...body,revision:`page-${Number(current.revision.slice(5))+1}`}
        visibility.set(id,next)
        return json(next)
      }
      if (path==='/api/data') {
        if (req.method()==='GET' && param('kind')==='skills') {
          const current=visibility.get(id)
          return json({kind:'skills',revision:'skills-data-1',items:[skill],pageEnabled:current.enabled,pageRevision:current.revision})
        }
        if (!body) {
          assert.equal(param('kind'),'friends')
          return json(friends)
        }
        assert.equal(body.kind,'friends')
        assert.equal(body.revision,'list-v1')
        return json({kind:'friends',revision:'list-v2',items:body.rows.map(row=>row.value)})
      }
      if (path==='/api/save') return json({...body,meta:{...article.meta,...body.meta},revision:'sha-2'})
      if (path==='/api/archive') return json({ok:true})
      throw new Error('Unexpected request: '+path)
    } catch(error) {errors.push(error.message);return json({error:error.message},500)}
  })
  const page=await context.newPage()
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const nav=name=>page.locator(`.nav-item[title="${name}"]`).click()
  const title=name=>page.getByRole('heading',{name,exact:true}).waitFor()
  const label=name=>page.getByLabel(name,{exact:true})
  const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const confirm=async(name,accept=false)=>{
    await click(name)
    return answerConfirmation(page,accept?'accept':'cancel',accept?undefined:button(name))
  }
  const history=path=>calls.filter(call=>call.path==='/api/'+path)
  const switchWrites=()=>history('page-switches').filter(call=>call.method==='POST')
  const skillSwitch=page.getByRole('switch',{name:'技能图谱',exact:true})
  const switchState=enabled=>page.getByRole('switch',{name:'技能图谱',exact:true,checked:enabled}).waitFor()
  async function toggleSkills(enabled) {
    const before=calls.length
    await switchState(!enabled)
    await skillSwitch.click()
    const question=await answerConfirmation(page,'accept')
    for (const target of ['config/skills.yaml',fullName,branch]) assert.ok(question.includes(target),question)
    await switchState(enabled)
    const writes=calls.slice(before).filter(call=>call.method==='POST')
    assert.deepEqual(writes.map(call=>[call.path,call.id]),[['/api/page-switches','tab-1']])
  }
  async function overview() {
    await title('创作概览')
    await page.getByRole('group',{name:'内容统计'}).waitFor()
  }
  async function articles() {
    await overview()
    if (page.viewportSize().width<=840) await click('切换侧栏')
    await nav('文章')
    await title('文章管理')
  }
  await page.goto(origin+'/?error=do-not-echo')
  await title('登录写作工作台')
  assert.ok(!(await page.locator('body').innerText()).includes('do-not-echo'))
  await page.goto(origin+'/?error=denied')
  await page.getByText(/已取消 GitHub 授权/).waitFor()
  assert.equal(history('library').length,0)
  await page.getByRole('link',{name:/GitHub 登录/}).click()
  await title('选择内容仓库')
  assert.equal(await page.getByText('在 GitHub 选择授权仓库').getAttribute('href'),installUrl)
  await page.setViewportSize({width:375,height:800})
  await noOverflow()
  await label('搜索仓库').fill('笔记 & stuff')
  await click('搜索')
  await page.getByText(fullName,{exact:true}).click()
  assert.equal(history('repos').at(-1).url.searchParams.get('q'),'笔记 & stuff')
  await click('加载更多分支')
  await label('选择分支').selectOption(branch)
  await noOverflow()
  await click('打开工作台')
  await articles()
  await noOverflow()
  assert.deepEqual(history('connect').at(-1).body,{fullName,branch})
  assert.equal(history('library').at(-1).id,'tab-1')
  assert.equal(await page.locator('[title="远程仓库"]').count(),0)
  await page.setViewportSize({width:1360,height:900})
  await page.reload()
  await articles()
  assert.equal(history('session').at(-1).id,'tab-1')
  const second=await context.newPage()
  await second.goto(origin)
  await second.getByText('选择内容仓库').waitFor()
  assert.equal(history('session').at(-1).id,undefined)
  await second.close()
  await page.locator('.data-row').click()
  await click('源码')
  await label('正文').waitFor()
  assert.equal(history('media').length,0)
  await page.getByTitle('插入图片').click()
  await page.getByText('还没有图片',{exact:false}).waitFor()
  await click('关闭媒体库')
  await page.getByTitle('选择封面').click()
  await click('关闭媒体库')
  assert.equal(history('media').length,1)
  await label('正文').fill('有未保存的段落')
  await click('切换仓库')
  await page.getByRole('alertdialog').waitFor()
  await page.keyboard.press('Control+s')
  assert.match(await answerConfirmation(page,'escape',button('切换仓库')),/未保存/)
  assert.equal(await label('正文').inputValue(),'有未保存的段落')
  assert.equal(history('save').length,0,'Ctrl+S in the confirmation must not create a commit')
  assert.match(await confirm('退出登录'),/未保存/)
  assert.equal(history('logout').length,0)
  await click('保存并提交')
  await page.getByText('已提交到 '+branch).waitFor()
  assert.equal(history('save').length,1)
  assert.equal(history('save').at(-1).body.body,'有未保存的段落')
  const deletion = await confirm('删除并提交')
  for (const target of [fullName,branch,article.path]) {
    assert.ok(deletion.includes(target),`Deletion must identify ${target}`)
  }
  assert.match(deletion,/历史/)
  assert.match(deletion,/恢复|还原/)
  assert.equal(history('archive').length,0)
  await confirm('删除并提交',true)
  await title('文章管理')
  assert.equal(history('archive')[0].body.revision,'sha-2')
  await nav('媒体库')
  await page.getByText('还没有图片',{exact:false}).waitFor()
  await page.locator('input[type=file]').setInputFiles({name:'lake.png',mimeType:'image/png',buffer:Buffer.from('mock')})
  await page.waitForFunction(()=>document.querySelector('.rs-thumb img')?.naturalWidth>0)
  assert.equal(history('image')[0].url.searchParams.get('workspace'),'tab-1')
  await nav('站点设置')
  await page.getByLabel('昵称').fill('作者')
  await switchState(true)
  await skillSwitch.click()
  await answerConfirmation(page,'cancel',skillSwitch)
  await switchState(true)
  assert.equal(switchWrites().length,0)
  await toggleSkills(false)
  assert.equal(await page.getByLabel('昵称').inputValue(),'作者')
  assert.equal(history('settings').filter(call=>call.method==='POST').length,0)
  assert.match(await confirm('切换仓库'),/未保存/)
  await click('保存并提交个人资料')
  await page.getByText('个人资料已提交到 '+branch).waitFor()
  assert.equal(history('settings').at(-1).body.fields.name,'作者')
  await nav('页面数据')
  await click('编辑')
  await label('名称').fill('云端友链')
  await click('应用')
  assert.match(await confirm('切换仓库'),/未保存/)
  await click('保存并提交')
  await page.getByText('友情链接已提交到 '+branch).waitFor()
  assert.equal(history('data').at(-1).id,'tab-1')
  assert.equal(history('data').at(-1).body.rows[0].value.title,'云端友链')
  await click('技能图谱')
  await switchState(false)
  await click('编辑')
  await label('名称').fill('待保存的技能')
  await click('应用')
  await toggleSkills(true)
  // The second toggle uses the new config revision, not the skill document's revision.
  await toggleSkills(false)
  assert.deepEqual(switchWrites().map(call=>call.body.revision),['page-1','page-2','page-3'])
  // A concurrent configuration edit must not overwrite the draft when resolving the conflict.
  visibility.set('tab-1',{kind:'skills',enabled:true,revision:'page-5'})
  await skillSwitch.click()
  await answerConfirmation(page,'accept')
  await page.getByRole('alert').filter({hasText:'配置已更新'}).waitFor()
  await switchState(false)
  assert.equal(switchWrites().at(-1).body.revision,'page-4')
  await click('刷新开关')
  await switchState(true)
  assert.equal(history('page-switches').at(-1).method,'GET')
  await page.locator('.entity-row').filter({hasText:'待保存的技能'}).waitFor()
  assert.equal(history('data').filter(call=>call.method==='POST').length,1)
  assert.match(await confirm('切换仓库'),/未保存/)
  await confirm('撤销更改',true)
  await page.locator('.entity-row').filter({hasText:skill.name}).waitFor()
  await click('切换仓库')
  await click('加载更多仓库')
  await page.getByText('demo/ReadOnly',{exact:true}).click()
  await click('打开工作台')
  await articles()
  assert.equal(history('library').at(-1).id,'tab-2')
  assert.equal(await button('新建文章').count(),0)
  await page.locator('.data-row').click()
  assert.equal(await label('正文').isEditable(),false)
  assert.equal(await label('标题').isEditable(),false)
  assert.equal(await button('分类').isDisabled(),true)
  await click('即时')
  await page.locator('.pv-article').waitFor()
  assert.equal(await page.locator('.editor [contenteditable=true]').count(),0)
  await click('源码')
  await page.keyboard.press('Control+s')
  await nav('站点设置')
  await page.getByLabel('昵称').waitFor()
  assert.equal(await page.getByLabel('昵称').isEditable(),false)
  await switchState(true)
  assert.ok(await skillSwitch.isDisabled(),'Settings visibility must be read-only')
  await nav('页面数据')
  await click('查看')
  assert.equal(await label('名称').isEditable(),false)
  assert.equal(await button('应用').count(),0)
  await page.keyboard.press('Escape')
  assert.equal(await button('新增友链').count(),0)
  await click('技能图谱')
  await switchState(true)
  assert.ok(await skillSwitch.isDisabled(),'Data visibility must be read-only')
  assert.equal(switchWrites().length,4)
  assert.equal(await button('保存并提交').count(),0)
  assert.equal(history('data').filter(call=>call.method==='POST').length,1)
  await nav('媒体库')
  await title('媒体库')
  assert.equal(await page.locator('input[type=file]').count(),0)
  assert.equal(history('save').length,1)
  await click('退出登录')
  await title('登录写作工作台')
  assert.equal(history('logout').at(-1).id,'tab-2')
  await page.getByRole('link',{name:/GitHub 登录/}).click()
  await page.getByText(fullName,{exact:true}).click()
  await click('打开工作台')
  await articles()
  expire=410
  await page.getByTitle('重新读取仓库内容').click()
  await click('重新选择仓库')
  await title('选择内容仓库')
  await page.getByText(fullName,{exact:true}).click()
  await click('打开工作台')
  await articles()
  await page.locator('.data-row').click()
  await click('源码')
  await label('正文').fill('仍需保留的内容')
  expire=401
  await click('保存并提交')
  await page.getByText(/GitHub 登录已过期/).waitFor()
  assert.equal(await label('正文').inputValue(),'仍需保留的内容')
  assert.match(await confirm('重新登录',true),/未保存/)
  await title('登录写作工作台')
  local=true
  await page.reload()
  await articles()
  await page.getByText('本地模式').waitFor()
  assert.equal(await page.locator('[title="远程仓库"]').count(),1)
  await click('新建文章')
  await click('源码')
  await label('正文').fill('本机草稿')
  assert.match(await confirm('返回列表'),/未保存/)
  assert.equal(await label('正文').inputValue(),'本机草稿')
  assert.equal(await button('保存').count(),1)
  assert.equal(await button('切换模式').count(),0)
  await confirm('返回列表',true)

  // A fresh hybrid tab must not read either content library until the user picks one.
  hybrid=true
  const readCount=history('library').length
  await page.reload()
  await title('选择工作模式')
  await page.setViewportSize({width:360,height:790})
  await click('GitHub 仓库')
  await title('启用 GitHub 仓库')
  await noOverflow()
  assert.equal(history('library').length,readCount)
  await click('切换到深色')
  await page.emulateMedia({reducedMotion:'reduce'})
  configured=true
  await page.reload()
  await title('选择工作模式')
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
  await click('本地内容库')
  await overview()
  assert.equal(history('library').at(-1).source,'local')
  await page.reload()
  await overview()
  assert.equal(history('session').at(-1).source,'local')
  await click('新建文章')
  await label('标题').fill('本机的新文章')
  await click('切换侧栏')
  assert.match(await confirm('切换模式'),/未保存/)
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:1360,height:900})
  let release
  holdSave = new Promise(resolve=>{release=resolve})
  await Promise.all([page.waitForRequest('**/api/local/save'),click('保存')])
  await click('切换模式')
  await page.getByText('操作正在进行，请稍候。').waitFor()
  assert.equal(history('save').at(-1).source,'local')
  release(); holdSave=undefined
  await page.getByText('已保存到本地',{exact:true}).waitFor()
  await click('返回概览')
  await overview()
  await nav('远程仓库')
  await page.getByText('尚未连接远程仓库').waitFor()
  assert.equal(history('git').at(-1).source,'local')
  await click('切换模式')
  await click('GitHub 仓库')
  await title('登录写作工作台')
  await click('返回模式选择')
  await title('选择工作模式')
  await page.goto(origin+'/?source=github&error=denied')
  await page.getByText(/已取消 GitHub 授权/).waitFor()
  assert.equal(new URL(page.url()).search,'')
  await page.getByRole('link',{name:/GitHub 登录/}).click()
  await title('选择内容仓库')
  assert.equal(history('session').at(-1).source,'github')
  await click('返回模式选择')
  await click('GitHub 仓库')
  await page.getByText(fullName,{exact:true}).click()
  await click('打开工作台')
  await overview()
  const githubID=history('library').at(-1).id
  assert.ok(githubID)
  assert.equal(history('library').at(-1).source,'github')
  assert.equal(await page.locator('[title="远程仓库"]').count(),0)
  await nav('媒体库')
  await page.waitForFunction(()=>document.querySelector('.rs-thumb img')?.naturalWidth>0)
  assert.equal(history('image').at(-1).source,'github')
  assert.equal(history('image').at(-1).url.searchParams.get('workspace'),githubID)
  const cleanTab=await context.newPage()
  await cleanTab.goto(origin)
  await cleanTab.getByText('选择工作模式').waitFor()
  await cleanTab.close()
  await page.reload()
  await overview()
  assert.equal(history('library').at(-1).id,githubID)
  await click('新建说说')
  await click('源码')
  await label('正文').fill('混合模式下的云端内容')
  await click('保存并提交')
  await page.getByText('已提交到 main',{exact:true}).waitFor()
  assert.equal(history('save').at(-1).source,'github')
  assert.equal(history('save').at(-1).id,githubID)
  await click('切换模式')
  await click('本地内容库')
  await overview()
  await nav('媒体库')
  await page.waitForFunction(()=>document.querySelector('.rs-thumb img')?.naturalWidth>0)
  assert.equal(history('image').at(-1).source,'local')
  assert.equal(history('image').at(-1).url.searchParams.has('workspace'),false)
  assert.deepEqual(errors,[])
  console.log('Cloud UI OK: login, repo and branch selection, per-tab headers, edits, archive, uploads, settings, page switches, read-only access, expiry, local guard, hybrid routing, source switch and pending writes')
} finally { await browser.close() }
