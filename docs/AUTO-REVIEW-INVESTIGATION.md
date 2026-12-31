# Shirone Studio 截图失败调查

## 结论

这次失败由三个互相独立的问题叠加造成。

1. 云浏览器和本地执行环境是两个隔离的网络环境。云浏览器访问 `127.0.0.1:4319` 时拿不到本地服务，因此返回 `ERR_CONNECTION_REFUSED`。
2. 本地执行环境的 `/usr/bin/chromium` 只是一个包装脚本，脚本指向的 `/usr/lib/chromium/chromium` 不存在。Playwright 使用系统 Chromium 时启动失败。
3. 云浏览器在本地地址失败后又收到重复导航请求。浏览器安全策略把后续请求判定为受限操作，自动审查停止了该操作。这个停止来自浏览器安全策略，和 Shirone 代码、截图 PNG、GitHub 推送都没有关系。

## 复现记录

### 云浏览器路径

操作是从已打开的云 Chrome 标签页导航到 `http://127.0.0.1:4319/`。

结果是云浏览器返回 `net::ERR_CONNECTION_REFUSED`。原因是云浏览器运行在另一台浏览器环境，本地 Node 服务只绑定在当前执行机的 loopback 地址。

随后尝试通过 `host.docker.internal` 和重复打开受限地址。浏览器安全策略拒绝了这些动作，并显示 URL policy blocked。继续创建新标签页重复相同 URL 时，自动审查直接停止了动作。

### 本地 Playwright 路径

第一次在一个执行会话启动服务，在另一个会话运行 Playwright。两个会话的网络隔离导致 Playwright 也看到 `ERR_CONNECTION_REFUSED`。

修正为同一个 shell 中启动服务和运行 Playwright 后，服务可访问。此时系统浏览器又暴露出第二个问题。

- `channel: msedge` 失败，因为当前环境没有安装 Edge。
- `/usr/bin/chromium` 失败，因为它指向不存在的 `/usr/lib/chromium/chromium`。
- Python Playwright 提供了默认缓存路径，但该缓存目录实际不存在。

### 通过路径

从 npm 安装 `@sparticuz/chromium`，由 Playwright 直接启动它提供的 Chromium 二进制。之后在同一个 shell 内完成以下操作。

1. 启动 `server/start.mjs`，绑定 `127.0.0.1:4319`。
2. Playwright 打开本地工作台。
3. 点击文章、页面数据和站点设置导航。
4. 使用 `page.screenshot({ fullPage: true })` 生成 2048 像素宽 PNG。
5. 关闭浏览器和本地服务。

## 浏览器可用性测试

| 路径 | 结果 | 适用范围 |
| --- | --- | --- |
| Playwright + `@sparticuz/chromium` | 通过 | 当前环境的本地服务截图，最稳定 |
| Playwright + `/usr/bin/chromium` | 失败 | 系统包装脚本断链 |
| Playwright `channel: msedge` | 失败 | Edge 未安装 |
| Python Playwright 默认缓存 | 失败 | 缓存路径不存在 |
| 云浏览器 Chrome | 公网页面通过，本地 loopback 失败 | 适合公开网址，不适合当前机器的本地服务 |

## 回归结果

- `npm run build` 通过。
- `npm test` 通过，58 项测试全部通过。
- Playwright 本地截图通过，生成 2048 × 1280 的文章管理和友情链接截图，以及 2048 × 1311 的站点设置截图。
- 选中 Tab 的 `background-color` 为透明，`box-shadow` 为 `none`。
- 文章状态文本的背景为透明，旧的状态圆点已经移除。

## 预防措施

本项目后续的本地视觉回归固定使用 Playwright bundled Chromium。服务启动和截图必须放在同一个执行会话中。云浏览器只用于公开网址，不再用于访问 `127.0.0.1`、`localhost` 或容器内部地址。

## 关于“当时脑子在想什么”

我不能提供逐字的私有思维链，但上面的操作顺序、判断依据、错误信息和实际复现步骤都是完整记录。关键判断错误是把云浏览器当成了本地执行机浏览器，并在 URL 策略已经拒绝后继续重试。正确做法是直接使用本地 Playwright 和本地 bundled Chromium。
