// Run against a disposable local workspace. Inspect actual computed motion,
// including the dialog portal and interrupted transitions.
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
import {studio} from '../server/index.mjs'

const root=await mkdtemp(join(tmpdir(),'studio-motion-'))
let browser,app
try {
  for (const path of ['config','content/posts','content/series']) await mkdir(join(root,path),{recursive:true})
  const put=(path,text)=>writeFile(join(root,path),text)
  await put('shirone.content.json','{"theme":"shirone"}')
  await put('config/site.yaml','title: 动效测试\nsite: https://example.org/\nlang: zh_CN\n')
  await put('config/series.yaml','enable: true\ncardPosition: top\n')
  await put('content/series/coast.md','---\ntitle: 海岸线\n---\n')
  await put('content/posts/note.md','---\ntitle: 日记\nseries: coast\ncategory: 旅行\ndraft: true\n---\n正文')
  app=await studio(root,join(root,'trash'))
  await new Promise(done=>app.listen(0,'127.0.0.1',done))
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'})
  const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'no-preference'})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(6000)
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const idle=async()=>{
    await frames()
    await page.evaluate(()=>Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
  }
  const curves=async selector=>{
    const timing=await page.locator(selector).first().evaluate(el=>getComputedStyle(el).transitionTimingFunction)
    assert.match(timing,/^cubic-bezier/,selector)
  }
  const glyphs=async()=>{
    assert.doesNotMatch(await page.locator('body').innerText(),/[\u00b7\uff0b]|\[\+\]/u)
    assert.equal(await page.locator('svg[class*="-plus"]').count(),0)
  }
  await page.goto('http://127.0.0.1:'+app.address().port)
  await page.locator('.ov-entry').first().waitFor()
  await curves('.folder-paper')
  await glyphs()
  await page.locator('.ov-drafts .ov-entry').click()
  await page.locator('.cm-content').waitFor()
  await idle()
  // A zero-height inline box exposes the text baseline even at different font sizes.
  const checkCaption=async()=>{
    const [title,status]=await page.evaluate(()=>{
      const baseline=element=>{
        const marker=document.createElement('span')
        marker.style.cssText='display:inline-block;width:0;height:0;vertical-align:baseline'
        element.prepend(marker)
        const y=marker.getBoundingClientRect().top
        marker.remove()
        return y
      }
      return [baseline(document.querySelector('.section-trigger span') ?? document.querySelector('.edit-head h1')),
        baseline(document.querySelector('.save-label'))]
    })
    assert.ok(Math.abs(title-status)<0.5, 'Editor title and save status should share a baseline')
  }
  await checkCaption()
  await click('源码')
  await checkCaption()
  await click('即时')
  await page.locator('.cm-content').waitFor()
  const series=page.locator('.pv-series summary')
  await series.click()
  await idle()
  assert.match(await series.innerText(),/收起/)
  await series.click()
  await click('排版')
  await curves('.type-menu')
  await click('放大字号')
  await click('缩小字号')
  assert.equal(await page.locator('.type-menu output').innerText(),'17')
  await glyphs()
  await page.keyboard.press('Escape')
  const toggle=page.locator('.meta-toggle')
  const panel=page.locator('.attributes')
  const menu=page.locator('dialog.attribute-menu[open]')
  const movement=await toggle.evaluate(async button=>{
    button.click()
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    const slide=document.querySelector('.sheet').getAnimations()[0]
    return slide?.effect.getTiming()
  })
  assert.ok(movement?.duration>=200 && movement.duration<=450,'Column slide duration must use milliseconds')
  assert.match(movement.easing,/^cubic-bezier/)
  await curves('.switch-track > span')
  await curves('.attributes')
  await idle()
  const title=await page.locator('.pv-title').boundingBox()
  for (const width of [1280,960,390,320]) {
    await page.setViewportSize({width,height:width===320?480:800})
    await click('分类')
    await curves('dialog.attribute-menu[open]')
    await glyphs()
    assert.ok(await menu.evaluate(el=>{
      const box=el.getBoundingClientRect()
      return box.left>=0 && box.right<=innerWidth+1 && box.bottom<=innerHeight+1 && el.scrollWidth<=el.clientWidth
    }))
    await click('新建分类')
    await page.getByLabel('新分类名称').fill('临时内容')
    await page.keyboard.press('Escape')
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='分类')
    await click('分类')
    await menu.getByRole('listbox').waitFor()
    await page.keyboard.press('Escape')
    await page.waitForFunction(()=>!document.querySelector('.attribute-menu'))
  }
  await page.setViewportSize({width:1280,height:800})
  await toggle.evaluate(async button=>{
    for (let i=0;i<6;i++) {
      button.click()
      await new Promise(requestAnimationFrame)
    }
  })
  await idle()
  assert.equal(await panel.count(),1)
  assert.equal(await panel.getAttribute('inert'),null)
  assert.deepEqual(await page.locator('.pv-title').boundingBox(),title)
  await page.emulateMedia({reducedMotion:'reduce'})
  await click('关闭属性')
  await panel.waitFor({state:'detached'})
  await click('切换属性')
  await click('分类')
  await frames()
  assert.equal(await page.evaluate(()=>document.getAnimations().length),0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'detached'})
  await click('专注写作')
  await frames()
  assert.equal(await page.evaluate(()=>document.getAnimations().length),0)
  assert.deepEqual(errors,[])
  console.log('Motion OK: easing, portal bounds, rapid reopening, focus, reduced motion')
} finally {
  await browser?.close()
  app?.close()
  await rm(root,{recursive:true,force:true})
}
