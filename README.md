# Shirone Studio

给 [Shirone](https://github.com/LyraVoid/Shirone) 博客用的中文写作后台。在浏览器里写 Markdown、传图片、整理友链、改站点设置，内容仍然保存在你自己的文件夹或 GitHub 仓库里。

**只想先试试？** 跟着下面的「本机快速开始」操作，不用注册 GitHub 应用。想把后台放到公网，直接看 [用 Docker 部署](#docker)。

![Shirone Studio 即时编辑器：左边写文章，右边选择分类、封面和所属系列](docs/preview.png)

## 先选一种用法

| 你想做什么 | 从这里开始 | 点保存会发生什么 |
| --- | --- | --- |
| 在电脑上写自己的博客 | [本机快速开始](#local) · `local` | 写入本机文件，之后可以手动提交、推送 |
| 用手机编辑家里电脑或服务器上的博客 | [同一 Wi-Fi 下访问](#lan) · `local` | 写入运行 Studio 的那台机器 |
| 在公网登录 GitHub，选择仓库和分支 | [用 Docker 部署](#docker) · `github` | 直接向所选分支提交更改 |
| 一台电脑上既能改本机文件，又能切到 GitHub | [混合模式](#hybrid) · `hybrid` | 只写入当前选择的来源，两边不会自动同步 |

Studio 负责编辑，Shirone 主题负责把内容构建成博客。**部署 Studio 不会自动发布博客**。如果仓库已配置自动构建，推送或在线提交后才会按原有流程发布。

<a name="local"></a>

## 本机快速开始

准备好 [Node.js](https://nodejs.org/) **22.12 或更高版本**（含 npm）和 [Git](https://git-scm.com/downloads)。以下命令在 PowerShell、macOS 终端或 Linux 终端里执行。

### 1. 下载 Studio 和内容库

在一个空文件夹里打开终端。**第一次体验**可以直接复制这三行：

```sh
git clone https://github.com/Shanshui2024/Shirone-Studio.git
git clone --depth 1 https://github.com/LyraVoid/Shirone-Content.git shirone-content
cd Shirone-Studio
```

第二行下载的是[官方示例](https://github.com/LyraVoid/Shirone-Content)，适合试写，不会改到你的博客。要往自己的 GitHub 仓库推送，请换成你有写入权限的内容库。

**已经有自己的内容库？** 只执行上面第一行和第三行。在 `Shirone-Studio` 目录下新建一个名为 `.env` 的纯文本文件，填入实际路径。例如：

```dotenv
STUDIO_MODE=local
SHIRONE_CONTENT_DIR="D:/Blogs/my-content"
```

要选的是包含 `shirone.content.json` 的那层目录，文件里应有 `"theme": "shirone"`。别选主题源码目录，也不要选到 `content/posts` 里面。默认目录结构如下，按这个结构放置就不需要 `.env`：

```text
工作目录/
├─ Shirone-Studio/            ← 在这里启动后台，.env 也放这里
│  └─ package.json
└─ shirone-content/           ← 文章和配置放这里
   ├─ shirone.content.json
   ├─ config/
   ├─ content/
   ├─ data/
   └─ public/
```

### 2. 启动后台

**Windows** 可以直接双击 `启动管理后台.cmd`，它会在首次运行时安装依赖、构建并打开浏览器。也可以在 `Shirone-Studio` 目录里执行：

```sh
npm ci --include=dev
npm run build
npm start
```

浏览器打开 [http://127.0.0.1:4319](http://127.0.0.1:4319)，看到「创作概览」和文章列表就成功了。写作时保留终端窗口，按 `Ctrl+C` 停止。下次只需 `npm start`。在没有桌面的服务器上用 `npm run serve`，它不会自动打开浏览器。

> 不写 `.env` 默认是 `local`。如果从 [.env.example](.env.example) 复制，请留意示例第一项是 `hybrid`。修改 `.env` 后需停止旧服务再启动；终端里已设置的同名环境变量优先。

### 3. 试写一篇文章

1. 点「新建文章」，输入标题，按回车进入正文。「即时」模式边写边排版，按一次 `Enter` 分段，`Shift+Enter` 在段内换行。想直接改 Markdown，切换到「源码」。
2. 在「文章属性」选分类、标签和封面。可以先勾选「草稿」，点「保存」或按 `Ctrl/⌘+S`。回到文章列表重新打开，确认内容已经保存。
3. 准备发布时取消「草稿」再保存。使用本地 Git 的话，按下面的步骤把文章和配图一起推送。

<details>
<summary><strong>本机写完后，怎样提交和推送到自己的仓库？</strong></summary>

先确认内容库是你自己的 Git 克隆，`origin` 下已有同名分支。在**内容库目录**运行以下命令，确认地址、提交身份和远程连接。Studio 使用启动它的系统账户已有的 Git 凭据。

```sh
git remote -v
git config user.name
git config user.email
git ls-remote origin HEAD
```

建议每次开始写作前先在「远程仓库」点「检查远程」。有更新时，在工作区干净的情况下点「拉取」。

写完后，核对差异，勾选文章、配图和配置，填写说明，点「提交到本地」。再核对「待推送」中的**所有提交**，点「推送到远程」。如果本地和远程都有新提交，Studio 不会强制覆盖，请先用 Git 合并，再回来刷新。

</details>

<a name="lan"></a>

## 同一 Wi-Fi 下访问

先让电脑或家里的服务器按上面的步骤跑起来。把以下内容加入它的 `.env`，重启 Studio：

```dotenv
STUDIO_LAN=1
```

1. 电脑打开 [手机访问](http://127.0.0.1:4319/lan)，查看局域网地址和 8 位配对码。
2. 手机连接同一网络，打开电脑显示的地址，输入配对码。**手机上不能用 `127.0.0.1`**，那指向手机自己。
3. 配对码 5 分钟内有效，只能用一次。配对后可编辑本机内容，不能操作 Git。连接最长 8 小时；服务重启或手机 IP 变化后需要重新配对。

<details>
<summary><strong>家用服务器没有桌面，或想让同一子网的设备免配对访问？</strong></summary>

保留 `STUDIO_LAN=1`，再加下面这行。把地址改成**运行 Studio 的机器**实际使用的私有 IPv4 地址，不能填 `0.0.0.0` 或手机地址。

```dotenv
STUDIO_LAN_DIRECT=192.168.1.10
```

重启后，示例中的访问地址为 `http://192.168.1.10:4319`。同一子网的**所有设备**都能直接查看和修改草稿、文章和设置。若还要让它们使用服务器的 Git 身份拉取、提交和推送，再设置 `STUDIO_LAN_ADMIN=1`。这不会共享电脑上的 GitHub 登录会话。

只在可信的内网使用，不要做公网端口映射。要恢复配对，删除 `STUDIO_LAN_DIRECT` 和 `STUDIO_LAN_ADMIN` 后重启；要关闭局域网访问，再删除 `STUDIO_LAN`。

</details>

<a name="docker"></a>

## 用 Docker 部署到公网

适合从不同设备登录，或让其他人管理各自的 GitHub 内容库。准备一台装有 **Git、Docker 和 Docker Compose** 的服务器、一个指向服务器的域名，以及一个已有的 Shirone 内容仓库。下面用 `studio.example.com` 举例，请替换成自己的域名。只想在本机试 Docker 的话，可以先用 `http://127.0.0.1:3000`，跳过第 4 步。

仓库自带的 [Compose 配置](compose.yaml) 只运行 GitHub 模式。用户通过 GitHub 登录，不需要把内容库克隆到服务器，也不需要数据库。Studio 有后端，不能只把 `dist/` 上传到静态托管平台。

### 1. 注册 GitHub App

部署者只需注册一次。打开 [新建 GitHub App](https://github.com/settings/apps/new)，给应用起一个名字。下表选**同一行**填写，`PUBLIC_URL` 就是用户实际打开的地址。

| 用途 | Homepage URL / `PUBLIC_URL` | Callback URL |
| --- | --- | --- |
| 公网部署 | `https://studio.example.com` | `https://studio.example.com/auth/callback` |
| 先在本机试 Docker | `http://127.0.0.1:3000` | `http://127.0.0.1:3000/auth/callback` |
| 本机混合模式 | `http://127.0.0.1:4319` | `http://127.0.0.1:4319/auth/callback` |

- **Webhook**：取消勾选 `Active`。留空 `Setup URL`，不要勾选安装时请求用户授权。登录由 Studio 发起。
- **Repository permissions**：把 `Contents` 设为 `Read and write`，`Metadata` 保持只读。只想让用户查看时，`Contents` 设为只读即可。
- **安装范围**：自己用就选当前账号。要允许别人安装到他们自己的账号或组织，选 `Any account`。

创建应用后，记下 **Client ID**（不是 App ID），生成并保存 **Client secret**。打开应用的公开页面，例如 `https://github.com/apps/my-shirone-studio`，最后一段 `my-shirone-studio` 就是配置里的 `GITHUB_APP_SLUG`。

### 2. 下载项目，填好配置

在服务器上执行：

```sh
git clone https://github.com/Shanshui2024/Shirone-Studio.git
cd Shirone-Studio
```

在 `compose.yaml` 旁新建 `.env`，把以下示例中的域名和三项应用信息换成自己的值。不要把密钥提交到 Git。

```dotenv
STUDIO_MODE=github
PUBLIC_URL=https://studio.example.com
GITHUB_SCOPE=app
GITHUB_APP_SLUG=my-shirone-studio
GITHUB_CLIENT_ID=替换为应用的ClientID
GITHUB_CLIENT_SECRET=替换为应用的ClientSecret
GITHUB_ALLOWED_IDS=
```

**如果只给自己用**，请在 `GITHUB_ALLOWED_IDS` 填 GitHub 数字用户 ID。打开 `https://api.github.com/users/你的用户名`，找顶层的 `id`。多个 ID 用英文逗号隔开。留空表示所有能授权的用户都能登录，各自只能访问自己有权限的仓库。

<details>
<summary>已经注册了 OAuth App，可以继续用吗？</summary>

可以。[OAuth App](https://github.com/settings/applications/new) 的首页和回调地址按上表填写。用它自己的 Client ID 和 Client secret，删掉 `GITHUB_APP_SLUG`，把 `GITHUB_SCOPE` 改成 `public_repo`（只用公开仓库）或 `repo`（包括私有仓库）。如果希望只授权指定仓库，优先用 GitHub App。

</details>

### 3. 启动并检查服务

```sh
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:3000/healthz
```

看到 `{"ok":true}` 表示后端已启动。若还没有响应，稍等几秒再试，或执行 `docker compose logs --tail=80 studio` 看启动日志。

Compose 只把端口映射到**宿主机的 `127.0.0.1:3000`**，不会读取 `.env` 里的 `PORT`、`STUDIO_MODE` 或本机内容路径。本机试用时可以直接访问 `http://127.0.0.1:3000`。公网使用还要完成下一步。

### 4. 让域名指向 Studio

在反向代理中，把 `https://studio.example.com` 转发到 `http://127.0.0.1:3000`，保留浏览器发来的 `Host`（包括非标准端口）。例如，同一台宿主机上运行 Caddy 时，在 `Caddyfile` 加入下面这段并重新加载 Caddy：

```caddyfile
studio.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

请使用独立域名的根路径，不能挂在 `/studio/` 这样的子目录下。不要缓存 `/api/` 和 `/auth/`，也不要把授权回调的查询参数记入访问日志。

打开 `https://studio.example.com/healthz` 也应看到 `{"ok":true}`。再打开首页，确认能看到「使用 GitHub 登录」。

### 5. 登录，选择仓库和分支

1. 点「使用 GitHub 登录」。第一次使用 GitHub App 时，点「在 GitHub 选择授权仓库」，安装应用并授权你的**内容仓库**。回到 Studio 刷新仓库列表。
2. 选择仓库和分支，点「打开工作台」。目标分支的根目录需要有 `shirone.content.json`。若要先试用，建议选择测试分支。
3. 新建一篇草稿，点「保存并提交」，到 GitHub 的对应分支查看最新提交。能看到这篇草稿，就证明登录、读取和写入都已正常工作。

**在线保存就是提交。** 草稿也会写入仓库，公开仓库里的草稿源码是公开的。上传图片、修改配置和删除内容也会单独提交。放弃编辑不会撤销已经上传的图片。

![选择 GitHub 仓库和分支](docs/connect.png)

<details>
<summary><strong>不用 Docker，直接用 Node.js 运行 GitHub 模式</strong></summary>

安装 Node.js 22.12+ 和 npm，按上面的步骤注册应用、配置 `.env`，在项目目录运行：

```sh
npm ci --include=dev
npm run build
npm run cloud
```

`npm run cloud` 固定启动 GitHub 模式，默认监听 `127.0.0.1:3000`。可用 `LISTEN_HOST` 和 `PORT` 调整。要长期运行，请交给服务器上的进程管理器托管；公网仍需要 HTTPS 和反向代理。

</details>

<a name="hybrid"></a>

## 混合模式：在本机和 GitHub 之间切换

先按[本机快速开始](#local)准备好本地内容库。在 `.env` 中填入以下配置，再执行 `npm start`：

```dotenv
STUDIO_MODE=hybrid
SHIRONE_CONTENT_DIR=../shirone-content
PORT=4319
PUBLIC_URL=http://127.0.0.1:4319
```

现在可以选择「本地内容库」。要开启「GitHub 仓库」，按[注册应用的步骤](#docker)使用表格里**本机混合模式**那一行的地址，把 `GITHUB_` 开头的配置补到同一个 `.env` 里，然后重启。`PUBLIC_URL` 的端口必须与 `PORT` 相同，主机名用 `127.0.0.1`。

点侧栏的「切换模式」即可重新选择。选择只对当前标签页生效；如果两边指向同一仓库，在线提交后记得回到本地「检查远程」并拉取。

![混合模式的来源选择页](docs/modes.png)

## 日常使用

| 想做什么 | 在哪里操作 |
| --- | --- |
| 继续写草稿 | 「概览」里打开最近文章或草稿，也可以按月份查看发文记录。 |
| 写提示框、公式或图表 | 「即时」→「组件」插入模板。点区块修改，移开光标看效果。外部图片需要点击加载，最终排版以博客构建结果为准。 |
| 把几篇文章归成一个系列 | 在「系列」里新建，再到文章属性里选「所属系列」。文章没有单独设置分类时，会沿用系列的默认分类。 |
| 发一条带图的短消息 | 打开「动态（说说）」。动态显示在 `/moments/`，不占用文章分类。 |
| 换浏览器标签页图标 | 「站点设置」→「基本信息」→「浏览器标签页图标」。可分别设置浅色和深色版本。 |
| 增删友链、项目或设备 | 打开「页面数据」，修改条目后保存列表。保存数据不会自动启用对应页面。 |
| 在博客上显示某个页面 | 在「站点设置」→「页面与组件」启用页面。需要导航入口时，再检查「博客导航」。重新构建博客后生效。 |
| 上传封面或插图 | 「媒体库」上传到 `public/images/uploads/`，单张不超过 10 MiB。图片上传后立即写入，记得在本地提交时勾选。 |

<details>
<summary>查看概览和页面数据截图</summary>

![创作概览：发文趋势、最近文章和草稿箱](docs/overview.png)

![页面数据：管理友情链接](docs/data.png)

</details>

<details>
<summary>Studio 会改哪些文件？误删文章怎么恢复？</summary>

- 内容库里的 `content/posts/` 是文章，`content/moments/` 是动态，`content/series/` 是系列介绍，`content/spec/` 是已有的独立页面。系列文件直接放在 `content/series/` 下，文件名用于关联文章。
- 站点配置在 `config/`。例如 `site.yaml` 保存站点信息和图标，`nav-bar.yaml` 保存博客导航。大多数页面开关修改对应 YAML 的 `enable` 字段。
- 「页面数据」编辑 `data/` 里的 `friends.ts`、`projects.ts`、`devices.ts`、`games.ts`、`skills.ts`、`timeline.ts`、`compass.ts`、`anime.ts` 和 `music.ts`。支持模板中的静态数组，不执行仓库代码。若使用了函数调用或展开表达式，需要手动编辑源文件。
- 在本地选择「移至回收目录」后，可在 **Studio 目录**的 `trash/<时间>/content/` 找到原文件，按原路径放回内容库即可。此操作要求两个目录在同一磁盘上。在线删除会提交到 GitHub，需要从 Git 历史恢复。

</details>

## 常见问题

| 现象 | 先检查这里 |
| --- | --- |
| 找不到内容仓库 | 检查 `.env` 是否被保存成 `.env.txt`。确认 `SHIRONE_CONTENT_DIR` 指向包含 `shirone.content.json` 的根目录。只有远程仓库时用 `github` 模式。 |
| Windows 提示禁止运行 `npm.ps1` | 把命令里的 `npm` 换成 `npm.cmd`，或双击 `启动管理后台.cmd`。 |
| 提示端口被占用 | 先关闭旧服务，或在 `.env` 写 `PORT=4321` 后重启 Node。使用混合登录时，还要同步修改 `PUBLIC_URL` 和 GitHub 回调地址。 |
| 手机打不开 | 检查两台设备是否在同一子网、电脑防火墙是否允许该端口，以及 Wi-Fi 是否开启访客隔离。切换网络后重启 Studio。 |
| 域名能打开但登录回调失败 | 比对地址栏、`PUBLIC_URL`、GitHub 的 Callback URL。协议、主机和端口必须对应；回调末尾加 `/auth/callback`。反向代理需要保留原始 `Host`。 |
| 登录后找不到仓库 | 检查 GitHub App 安装到了哪个账号或组织、是否选中了目标仓库。授权后刷新列表，再确认分支里有内容库标记文件。 |
| 可以查看但不能写入 | 确认账号和应用都有写权限。受保护的分支可能禁止直接提交，可换到自己的写作分支。 |
| 保存时提示文件已变更 | 先复制尚未保存的正文，再重新打开最新文件、合并修改。未保存内容没有自动备份。 |
| 后台已保存，博客却没变 | 依次检查草稿状态、发布日、是否已推送、博客使用的内容分支，以及博客构建或部署是否成功。 |

<details>
<summary>多人部署和大仓库有什么限制？</summary>

GitHub 登录会话保存在服务进程内，最长 8 小时。重启后需要重新登录，建议先用单实例部署。每个会话保留最近 4 个工作区。GitHub 模式面向独立内容库，最多读取 300 篇 Markdown、合计 8 MiB，单篇文章或单份配置不超过 1 MiB，仓库目录树最多 12,000 项。

</details>

## 更新 Studio

先保存正在编辑的内容。下面的命令在 **`Shirone-Studio` 目录**执行，和更新博客内容库是两件事。

**本机或 Node.js 部署**：按 `Ctrl+C` 停止旧服务，然后运行：

```sh
git pull --ff-only
npm ci --include=dev
npm run build
npm start
```

无桌面环境把最后一行换成原来的 `npm run serve` 或 `npm run cloud`。

**Docker Compose 部署**：

```sh
git pull --ff-only
docker compose up -d --build
docker compose ps
```

<details>
<summary>开发与测试</summary>

先执行 `npm ci --include=dev` 和 `npm run build`。运行浏览器测试需要本机 Edge，也可以把环境变量 `BROWSER_CHANNEL` 设为 `chrome`。测试使用临时内容库和模拟的 GitHub 接口。

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 文件读写、Git、授权、局域网权限和启动模式 |
| `npm run test:browser` | 创建、保存、重开、媒体和站点设置 |
| `npm run test:live` | 即时编辑、换行、撤销和手机属性选择器 |
| `npm run test:preview` | Shirone 组件、公式和 Mermaid 图表 |
| `npm run test:data` | 页面数据、排序、撤销和移动布局 |
| `npm run test:cloud` | GitHub 登录、选库、提交和只读权限 |
| `npm run test:hybrid` | 本地和 GitHub 来源切换、写入隔离 |

</details>
