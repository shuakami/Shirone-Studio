import assert from 'node:assert/strict'

// A form dialog may remain open behind the confirmation. Only interact with the top-level alert.
export async function answerConfirmation(page, action, returnFocus) {
  const alert = page.locator('dialog.studio-confirm[role="alertdialog"][open]')
  await alert.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('dialog.studio-confirm[open] .confirm-cancel'))
  assert.ok(await alert.evaluate(el => el.matches(':modal')), 'Confirmation must block the underlying page')
  if (page.viewportSize().width <= 420) {
    assert.ok(await alert.evaluate(el => {
      const box = el.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth
    }), 'Confirmation overflows the mobile screen')
  }
  const text = (await alert.innerText()).replace(/\s+/g, ' ')
  if (action === 'escape') await page.keyboard.press('Escape')
  else if (action === 'backdrop') await page.mouse.click(2, 2)
  else {
    assert.ok(action === 'cancel' || action === 'accept')
    await alert.locator(`.confirm-${action}`).click()
  }
  await alert.waitFor({ state: 'hidden' })
  if (returnFocus) {
    const target = await returnFocus.elementHandle()
    try { await page.waitForFunction(el => el === document.activeElement, target) }
    finally { await target.dispose() }
  }
  return text
}
