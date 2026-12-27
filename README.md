# Shirone Studio

[Shirone](https://github.com/LyraVoid/Shirone) 的写作工作台，可编辑本机目录，也可登录 GitHub 直接管理仓库。内容库根目录必须有 `shirone.content.json`，且其中的 `theme` 为 `shirone`。Studio 不会自动把普通仓库初始化为内容库。

![创作概览：内容统计、最近文章、发文趋势和草稿箱（演示数据）](docs/overview.png)

## 选择启动模式

| `STUDIO_MODE` | 适用场景 | 默认地址 | 保存行为 |
| --- | --- | --- | --- |
| `local`（未设置时的默认值） | 只在这台电脑上写作 | `http://127.0.0.1:4319` | 写入本地文件，提交和推送分开操作 |
| `hybrid`（`.env.example` 的示例值） | 在本机手动选择「本地内容库」或「GitHub 仓库」 | `http://127.0.0.1:4319` | 取决于当前标签页选中的来源，两边不自动同步 |
| `github` | 只用 GitHub，或部署给多人使用 | `http://127.0.0.1:3000` | 保存即提交到登录者选中的仓库和分支 |

`local` 和 `hybrid` 启动时都会检查本机内容库。将已有的内容库放在 Studio 同级的 `../shirone-content` 目录，即可跳过 `.env` 直接以本地模式启动。内容库在其他位置时，请先复制 `.env.example` 为 `.env`，设置 `STUDIO_MODE=local`，并取消 `SHIRONE_CONTENT_DIR` 前的注释、填入实际路径。没有本地副本时用 `github`。本机两种模式默认只监听 `127.0.0.1`，拒绝代理转发，请勿对公网开放。

### 首次启动

需要 Node.js 22.12+ 和 npm。Windows 可双击 `启动管理后台.cmd`，脚本会在缺少依赖或构建产物时安装、构建，再执行 `npm start`。也可在项目目录手动执行：

```sh
npm ci
npm run build
npm start
```

| 启动方式 | 如何选择模式 | 是否打开浏览器 |
| --- | --- | --- |
| `npm start` | 读取 `STUDIO_MODE` | 是；同端口已有匹配模式的工作台时直接打开 |
| `npm run serve` | 读取 `STUDIO_MODE` | 否；端口占用时退出 |
| `npm run cloud` | 固定 `github`，忽略 `STUDIO_MODE` | 否 |
| `docker compose up -d --build` | 构建并运行仅支持 GitHub 的容器，忽略 `STUDIO_MODE` | 否 |

### 切换模式和内容来源

三个 npm 启动脚本都会读取项目根目录的 `.env`（如果存在）。需要自定义时，将 `.env.example` 复制为 `.env`，按需修改。已在终端设置的同名环境变量优先。**修改配置后先在旧终端按 `Ctrl+C` 停止服务，再重新启动**，尤其是更换目录或 GitHub 凭据时。

```dotenv
STUDIO_MODE=hybrid
SHIRONE_CONTENT_DIR=../shirone-content
PORT=4319
PUBLIC_URL=http://127.0.0.1:4319
```

- 只想用本机目录：设为 `STUDIO_MODE=local`。`SHIRONE_CONTENT_DIR` 也可使用绝对路径，如 `D:/blogs/my-content`。
- 想随时切换：设为 `STUDIO_MODE=hybrid`。进入「选择工作模式」，选「本地内容库」或「GitHub 仓库」。进入工作台后点侧栏的「切换模式」返回选择页，无需重启。选择只对当前标签页生效。GitHub 工作台里的「切换仓库」仅重新选择远端仓库和分支。
- 混合模式下，`GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET` 都留空时仍可编辑本地文件，点击 GitHub 选项可查看配置说明。启用登录时须同时填好凭据和下方回调设置；`PUBLIC_URL` 必须是 `http://127.0.0.1:实际端口`，不要替换成 `localhost`。
- 只想用 GitHub：设为 `STUDIO_MODE=github`，删除示例中手动添加的 `PORT=4319` 或改为 `PORT=3000`，同步调整 `PUBLIC_URL` 和 GitHub 回调。正式部署使用 HTTPS 根地址。

![混合模式：选择本地或 GitHub 内容来源](docs/modes.png)

### 在同一 Wi-Fi 下用手机写作

1. 在 `local` 或 `hybrid` 模式的 `.env` 中设 `STUDIO_LAN=1`，重启 Studio。电脑仍使用 `http://127.0.0.1:4319`，不需要修改 `PUBLIC_URL` 或 GitHub 回调。
2. 在电脑上点击「手机访问」，或打开 `http://127.0.0.1:4319/lan`。使用自定义端口时替换 `4319`。
3. 手机连接同一 Wi-Fi，在浏览器打开电脑显示的局域网地址，输入 8 位配对码。配对码 5 分钟内有效，只能用一次。刷新配对码会使前一个码失效。

配对后可编辑电脑上的本地内容库，Git 操作与 GitHub 登录仅在电脑上提供。连接最长有效 8 小时，手机 IP 变化或服务重启后需重新配对。删除 `STUDIO_LAN` 并重启即可关闭局域网访问。

此选项监听 `0.0.0.0`，仅接受本机及同一私有 IPv4 子网的直连。局域网使用 HTTP，请仅在可信网络上开启，不要做公网端口映射。切换网络后请重启服务以更新地址。

## 配置 GitHub 和部署

以下授权设置适用于混合模式的 GitHub 来源和独立 GitHub 模式。只有独立 GitHub 模式可用于公网部署。该模式由 Node 同时提供前端、授权回调与仓库接口，可服务多位 GitHub 用户，无需数据库、本地 Git、内容库挂载或公共访问令牌。

### 1. 注册应用

推荐使用 [GitHub App](https://github.com/settings/apps/new)。部署者为一个站点注册一次，使用者只需登录并授权自己的仓库。开发和生产建议分别注册，避免在公开服务中混用回调地址。

在 GitHub 注册时，**Homepage URL** 与 `PUBLIC_URL` 一致，**Callback URL** 为该地址加 `/auth/callback`。请按实际端口或外部域名填写：

| 用途 | `PUBLIC_URL` / Homepage URL | Callback URL |
| --- | --- | --- |
| 本机混合模式 | `http://127.0.0.1:4319` | `http://127.0.0.1:4319/auth/callback` |
| 本机 GitHub 模式或 Docker | `http://127.0.0.1:3000` | `http://127.0.0.1:3000/auth/callback` |
| 正式站点示例 | `https://studio.example.com` | `https://studio.example.com/auth/callback` |

- GitHub App name 自定。关闭 Webhook 的 **Active**，留空 Setup URL，取消勾选 **Request user authorization (OAuth) during installation**。安装完成后回到 Studio 登录或刷新仓库列表。
- Repository permissions → **Contents: Read and write**，Metadata 保留只读。只想提供预览时可选 Contents 只读。无需 Actions、工作流、管理权限或私钥。
- 如果要让其他人安装到自己的账户或组织，选择 **Any account**。只给自己用可选当前账号。
- 创建后记下 **Client ID**（不是 App ID），生成 **Client secret**。应用主页 `https://github.com/apps/your-studio` 的 `your-studio` 就是 slug。

也可以注册 [OAuth App](https://github.com/settings/applications/new)，填写同样的首页和回调。此时留空 `GITHUB_APP_SLUG`，把 `GITHUB_SCOPE` 设为 `public_repo`（仅公开仓库）或 `repo`（也包括私有仓库）。OAuth App 权限范围比逐库授权更大。更换范围时如出现授权不匹配，请先在 GitHub 的 Authorized OAuth Apps 撤销旧授权，再登录。

### 2. 填写凭据

在 `.env` 中填写 `PUBLIC_URL`、`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。GitHub App 使用 `GITHUB_SCOPE=app`，还需填 `GITHUB_APP_SLUG`。可选 `GITHUB_ALLOWED_IDS=12345,67890` 只允许指定的 GitHub **数字用户 ID** 登录，留空允许所有能授权的用户。密钥只填在部署环境，不要写进前端、仓库或截图。

混合模式配置完成后，重新执行 `npm start`，选择「GitHub 仓库」即可。若要部署独立 GitHub 服务，可按下面两种方式任选其一。

### 3. 部署独立 GitHub 服务

**Docker Compose**：在目标主机上运行，或先用 `docker context show` 确认当前 Docker 引擎就是要部署的主机：

```sh
docker compose up -d --build
```

Compose 将容器端口固定映射至宿主机 `127.0.0.1:3000`，不会使用 `.env` 中的 `PORT` 或 `SHIRONE_CONTENT_DIR`。本机测试访问 `http://127.0.0.1:3000`，请与 `PUBLIC_URL` 保持一致，不要混用 `localhost`。公网部署时，使用独立 HTTPS 域名，反向代理到该端口并**保留原始 Host（含非标准端口）**，不要缓存或记录 `/auth/callback` 查询字符串及 `/api` 响应。示例 Caddyfile：

```caddy
studio.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**直接运行 Node.js**：在项目目录运行：

```sh
npm ci
npm run build
npm run cloud
```

`cloud` 默认只监听 `127.0.0.1:3000`，可用 `LISTEN_HOST` 和 `PORT` 调整。健康检查：`GET /healthz`。容器只有部署版入口，不包含本地 Git 控制器和本机内容库。

### 4. 连接内容库

![选择仓库和分支（演示数据）](docs/connect.png)

1. 点击「使用 GitHub 登录」。GitHub App 模式下若列表为空，点「在 GitHub 选择授权仓库」，安装到对应账号或组织，只选目标仓库。回到 Studio 刷新仓库列表。
2. 搜索并选择仓库，再选择分支。优先用单独的写作分支试用。非 Shirone 仓库不会被初始化或覆盖。
3. 云端「保存并提交」、`Ctrl+S`、修改配置、上传图片和删除均直接提交到所选分支。**草稿也会写入 GitHub**，公开仓库的源文件可被他人阅读。每张图片单独提交；放弃文章编辑不会撤销上传。删除可在 GitHub 历史找回。提交可能触发仓库已有的部署流程。受保护分支拒绝提交时请切换分支。
4. 同一文件远程发生变更会阻止覆盖，请先复制未保存的内容，重新载入后合并。只读仓库可查看和预览。退出登录清除本站会话；如需撤销 GitHub 授权或调整仓库范围，请在 GitHub 应用设置中操作。

部署版当前为单进程内存会话，使用 OAuth 授权码、PKCE 和独立的随机会话 Cookie。令牌不发给前端。会话最长 8 小时，服务重启或 GitHub 授权失效需重新登录。每个会话保留最近打开的 4 个工作区，多标签页分别指定目标，超过上限需重选。暂不支持无粘性的多副本部署。

适用于独立内容库：单篇 Markdown 与单份设置各限 1 MiB，最多 300 篇 Markdown、共 8 MiB，仓库目录最多 12,000 项。首次加载按需从 GitHub 读取文件，后续按版本复用；大仓库可能触及 GitHub 限流。

参考：[GitHub App 用户授权](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) · [OAuth App 权限](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) · [Contents API](https://docs.github.com/en/rest/repos/contents)

## 创作概览

打开内容库后默认进入「概览」。可直接新建文章、新建说说或打开媒体库；只读工作区提供浏览入口。

- 点击文章、说说、系列或独立页面的数量进入对应列表。读取失败的文件会单独提示，不计入统计。
- 「发文趋势」按文章的发布日期统计，不含草稿。默认展示近 12 个月，也可切换年份。点击有文章的月份即可筛选「最近文章」，再次点击或清除筛选即可恢复。
- 「最近文章」按发布日期排序。「草稿箱」同时列出文章和说说草稿，点击标题可继续编辑。这里展示的是仓库内容，不能据此判断网站是否已完成部署。

## 页面数据

![页面数据中的友情链接列表（演示数据）](docs/data.png)

打开侧栏的「页面数据」，选择需要维护的列表。用 `Ctrl+K` 搜索，点击名称打开表单，清空搜索后可用上下箭头排序。

1. 点击「新增」或编辑已有条目。头像、图片和封面可直接选用媒体库中的图片。上传新图片会立即写入，独立于数据表单的保存。
2. 点击「应用」将修改放回当前列表。可以继续编辑其他条目，也可以「撤销更改」恢复整份列表。切换类别或仓库前会提示尚未保存的修改。
3. 在列表中按 `Ctrl+S` 或点击「保存更改」。本地只更新当前文件；GitHub 模式下点「保存并提交」，同一列表的改动合并成一次提交。只读仓库仅提供查看。保存前会校验文件版本，发现冲突时不会覆盖其他人的修改。

| 类别 | 对应文件 | 表单内容示例 |
| --- | --- | --- |
| 友情链接 | `data/friends.ts` | 自动编号、站点地址、头像、标签 |
| 开源项目 | `data/projects.ts` | 阶段、技术栈、仓库、项目主页 |
| 个人设备 | `data/devices.ts` | 状态、主要规格和多条详细规格 |
| 游戏清单 | `data/games.ts` | 评分、平台、游玩状态和时长 |
| 技能图谱 | `data/skills.ts` | 分类、熟练度、图标 |
| 时间线 | `data/timeline.ts` | 日期、事件亮点和关联链接 |
| 站点罗盘 | `data/compass.ts` | 分组和组内导航 |
| 番剧收藏 | `data/anime.ts` | 观看状态、集数、播出时间和来源 |
| 本地音乐 | `data/music.ts` | 音频地址、封面、歌手、歌词和翻译 |

项目、设备、游戏、技能和时间线会读取相应 `config/*.yaml` 的分类建议。保存列表不会自动启用页面。番剧和音乐编辑的是本地数据源，页面是否使用这些条目取决于站点的数据源设置。

仅编辑已有文件中的标准静态导出数组（`friendsData` 等，音乐为 `musicTracks`），每个文件最多 1 MiB、5,000 项。工作台使用 TypeScript 解析语法，不执行仓库代码，保留数组外的类型定义和辅助函数。遇到函数调用、展开表达式或结构不兼容的字段时会提示手动检查源文件。

## 页面与组件开关

在「站点设置 → 页面与组件」开启或关闭开源项目、个人设备、游戏清单、技能图谱、时间线、番剧收藏、系列文章和侧栏音乐播放器。点击名称可以直接管理内容。对应的「页面数据」列表标题旁也有相同的开关。系列文章在「系列」中管理；音乐开关控制侧栏播放器。

工作台只显示已有配置中可编辑的顶层布尔值 `enable`。确认后只修改对应的 `config/*.yaml`，例如 `config/skills.yaml`，不会保存其他草稿或删除页面数据。本地模式写入本机，GitHub 模式单独提交到当前分支。遇到版本冲突，可点「刷新开关」重新读取配置，保留表单里的修改。

开关在站点重新构建、部署后生效。开启页面不会新增导航链接，如需在顶栏显示，请检查 `config/nav-bar.yaml`。

## 写作

![编辑器分栏预览：提示块、字段卡片、代码标签页与流程图（演示数据）](docs/preview.png)

- 按 `Ctrl+K` 搜索当前列表。选择文章标题进入编辑，`Ctrl+S` 保存。新文章和说说默认为草稿；文件名可输入 `tutorial/my-post` 等子路径。已有文件不改名。
- 编辑、分栏和预览共用一份正文。支持 Shirone 提示块、字段组、标签页、步骤、折叠、代码树和文件树、图片排版、行内标记、KaTeX 公式与 Mermaid 图表。代码块支持常用语言高亮与增删行标记。对照例子见下方。
- 这是编辑时的兼容预览。外部图片需点击加载，仓库卡片和第三方媒体不自动联网取数。Mermaid 使用隔离页面，只接收普通图表（最多 20 张、每张 20,000 字符，不支持自定义初始化指令）。不执行原始 HTML、MDX、任意路径引入或主题构建脚本。最终效果以对应版本 Shirone 构建为准。
- 文章、说说、系列对应 `content/posts`、`content/moments`、`content/series`。独立页面编辑 `content/spec` 中已有的文件。站点设置可分别保存基本信息、个人资料和公告。表单外的原有元数据保留。
- 媒体库列出 `public` 下的常用图片，上传到 `public/images/uploads`，每张上限 10 MiB。选图可插入正文或填入文章封面。上传立即写入，放弃编辑不会删除已上传的文件。
- 选择「本地内容库」时，保存只修改本地文件。**可发布**表示非草稿，不代表已上线。使用「远程仓库」提交并推送后，是否自动部署取决于你配置的构建流程。
- 当外部编辑器改动同一份文件时，保存会提示冲突。先复制未保存内容，再重新载入并合并。未保存的编辑没有自动备份。
- 本地内容库的「移至回收目录」将 Markdown 原文件移动到本项目 `trash/<时间>/content/...`，不会移动引用图片。恢复时把文件按原路径放回内容库并刷新列表。此功能要求内容库和管理项目在同一磁盘。

## 本地内容库的 Git 同步

使用本机 Git 管理内容仓库，读取现有 `origin` 和当前分支。支持常规克隆的仓库，远端已有同名分支，推送和拉取地址相同；使用现有 HTTPS 凭据或 SSH 密钥。Studio 不保存访问令牌。第一次使用前请在内容库终端确认 `git ls-remote origin` 可访问，并设置 Git 提交身份。尚未连接时，先在本机克隆远端 Shirone 内容库，或给已有仓库设置 `origin`。

1. 打开「远程仓库」→「检查远程」更新本地的分支记录，不改工作文件。有远程提交时，在干净工作区点击「拉取」，只允许快进。分叉、已暂存的文件或未解决的冲突请先用 Git 客户端处理。
2. 逐个查看差异，勾选文件，填写说明并「提交到本地」。快捷选项「仅选新增和修改的文章」不包含删除、配图或配置；需要时单独勾选。已有暂存、文件变化、超出可选范围的路径会阻止提交。
3. 在「待推送」中核对**所有**尚未推送的提交和目标地址，点击「推送到远程」并确认。不会自动推送或强制推送。如遇中断或超时，请先重新检查远程状态。

## 组件预览示例

在文章正文粘贴下面的 Markdown，然后选择「分栏」或「预览」：

````markdown
:::: field-group
::: field title
@type string
@required

文章的**展示标题**。
:::
::::

:::tabs
== 写作
标出 ==关键词==，隐藏 :spoiler[答案]。
== 公式
$E=mc^2$
:::

```mermaid
flowchart LR
  A[写作] --> B[预览] --> C[提交]
```
````

## 开发与测试

修改前端后执行 `npm run build`，修改服务端后重新启动服务。Windows PowerShell 如限制 npm 脚本，可将命令中的 `npm` 换为 `npm.cmd`。

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 文件读写、本地 Git、授权、HTTP、三种启动模式与模拟 GitHub API |
| `npm run test:browser` | 本地工作台的浏览器操作 |
| `npm run test:preview` | 编辑器预览、交互组件、公式和图表 |
| `npm run test:cloud` | 模拟 GitHub 登录、选库、写作、页面数据提交及只读权限 |
| `npm run test:data` | 友链增删改、排序、撤销、未保存提醒、罗盘导航与手机布局 |
| `npm run test:hybrid` | 概览按月筛选、模拟登录回调、切换后本地和 GitHub 同名文章的写入隔离 |

运行浏览器测试前先执行 `npm run build`。默认使用本机 Edge，可设 `BROWSER_CHANNEL=chrome`。测试不需要真实账号或内容仓库。
