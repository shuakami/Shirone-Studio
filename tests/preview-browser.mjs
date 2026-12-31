// Run after npm run build. This checks actual CSP and iframe behavior, without a user repository.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm, realpath } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'
import { studio } from '../server/index.mjs'

const base = await realpath(tmpdir())
const dir = await mkdtemp(join(base, 'shirone-preview-'))
const root = join(dir, 'fixture')
const errors = [], requests = []
const md = `## 你好

:::: tabs#runtime
@tab Node.js#node

:::note[示例]
==加亮=={.tip} :spoiler[答案] SSR [+term]
:::

@tab:active Bun#bun

:::steps[步骤]
1. 安装
2. 运行
:::
::::

:::tabs
== 标签 A
A
== 标签 B
B
:::

:::code-tree{entry="src/demo.ts" title="示例"}
~~~css title="style.css"
.foo { color: red; }
~~~
~~~ts title="src/demo.ts" ins={1}
const test = 42;
~~~
:::

:::collapse accordion
- :+ 第一项

  展开的正文
- 第二项

  折叠的正文
:::

:::: field-group
::: field title
@type string
@required

字段 **说明**
:::
::::

::github{repo="LyraVoid/Shirone"}

:::file-tree
- src/
  - entry.ts
:::

$E=mc^2$

~~~mermaid
flowchart LR
A[写作] --> B[发布]
~~~

<script>alert(1)</script>

![remote](https://example.org/tracker.png){width=75%}

![alt w-60%](https://example.org/alt.png "图注" )

![blocked](/../foo.png)

*[SSR]: Server-Side Rendering

[+term]:
  示例术语定义`

let browser, app
try {
  await mkdir(join(root, 'config'), {recursive:true})
  await writeFile(join(root, 'shirone.content.json'),'{"theme":"shirone"}')
  await writeFile(join(root, 'config/site.yaml'),'title: Demo\nsite: https://example.org/\nlang: zh_CN\n')
  app = await studio(root, join(dir, 'trash'))
  await new Promise(done => app.listen(0,'127.0.0.1',done))
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'})
  // Keep every test block in CodeMirror's viewport during the interaction checks.
  const page = await browser.newPage({viewport:{width:1440,height:4800}})
  const origin = `http://127.0.0.1:${app.address().port}`
  page.on('pageerror',e => errors.push(e.message))
  page.on('console',msg => {if (msg.type()==='error') console.warn('console', msg.text().slice(0, 250))})
  await page.route(/^https?:/, route => {
    const url = route.request().url()
    if (url.startsWith(origin+'/')) return route.continue()
    requests.push(url)
    return route.abort()
  })
  page.setDefaultTimeout(3500)
  await page.goto(origin)
  await page.getByRole('button',{name:'新建文章',exact:true}).first().click()
  await page.getByRole('button',{name:'源码',exact:true}).click()
  await page.getByLabel('正文',{exact:true}).fill(md)
  await page.getByRole('button',{name:'即时',exact:true}).click()
  const view = page.locator('.live-body')
  const find = selector => view.locator(selector)
  try {
    await find('.katex').first().waitFor()
    await find('.pv-steps li').first().waitFor()
    await find('.pv-tabs button').first().click()
    await find('.pv-note .pv-marker-tip').waitFor()
    await find('.pv-spoiler').click()
    assert.equal(await find('.pv-spoiler').getAttribute('aria-pressed'), 'true')
    assert.equal(await find('.pv-explain').count(), 2)
    await find('.pv-explain').first().click()
    assert.match(await find('.pv-definition').first().innerText(), /Server-Side/)
    await find('.pv-tabs').nth(1).locator('button').first().press('ArrowRight')
    assert.equal(await find('.pv-tabs').nth(1).locator('button').last().getAttribute('aria-pressed'),'true')
    await find('.pv-ins .hljs-keyword').waitFor()
    await find('.pv-explorer .pv-tree button').first().click()
    await find('.pv-explorer .hljs-selector-class').waitFor()
    await find('.pv-collapse summary').last().click()
    assert.equal(await find('.pv-collapse[open]').count(),1)
    assert.equal(await find('.pv-field .pv-required').innerText(),'必填')
    assert.equal(await find('.pv-repo').getAttribute('href'),'https://github.com/LyraVoid/Shirone')
    await find('.pv-tree').last().locator('summary').click()
    assert.equal(await find('.pv-tree').last().locator('.pv-leaf').isVisible(),false)
    // CodeMirror uses empty image elements to position the caret around widgets.
    assert.equal(await find('script, img:not(.pv-mermaid img, .cm-widgetBuffer:not([src]))').count(),0)
    assert.equal(await find('.pv-remote').first().getAttribute('style'),'width:75%')
    assert.equal(await find('.pv-remote').last().getAttribute('style'),'width:60%')
    assert.equal(await find('.pv-caption').innerText(),'图注')
    await find('.pv-mermaid img').waitFor({timeout:20000})
    assert.ok(await find('.pv-mermaid img').evaluate(el => el.naturalWidth > 0))
    await page.getByLabel('标题',{exact:true}).fill('改标题')
    assert.equal(await page.locator('.pv-title textarea').inputValue(),'改标题')
    assert.equal(await find('.pv-mermaid img').count(),1)
    assert.equal(await find('.pv-spoiler').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(requests,[])
    assert.deepEqual(errors,[])
  } catch (error) {
    console.error('Preview:', (await view.innerText()).slice(0,700), errors)
    throw error
  }
  console.log('Preview OK: interactive nested containers, inline hints, code, syntax, KaTeX, Mermaid, remote images blocked')
} finally {
  await browser?.close()
  app?.close()
  if (dirname(dir)===base && resolve(dir)===await realpath(dir)) await rm(dir,{recursive:true,force:true})
}
