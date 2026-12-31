// Shared by the form renderer and the server. Only the server decides which files may be edited.
const field = (key, label, type = 'text', options = {}) => ({ key, label, type, ...options })
const required = (key, label, type, options) => field(key, label, type, { required: true, ...options })
const choice = (key, label, options) => required(key, label, 'select', { options })
const title = required('title', '标题')
const name = required('name', '名称')
const id = required('id', '标识')
const key = required('key', '标识')
const category = required('category', '分类', 'category')
const year = field('year', '年份')
const icon = field('icon', '图标', 'text', { placeholder: 'Iconify 图标名' })
const cover = field('cover', '封面', 'image')
const link = field('link', '相关链接', 'url')
const description = field('description', '描述', 'textarea')
const tags = field('tags', '标签', 'tags')
const enable = field('enable', '启用', 'boolean', { default: true })
const featured = field('featured', '推荐', 'boolean')
const label = required('label', '链接名称')
const group = (key, label, fields) => field(key, label, 'group', { fields })
const list = (key, label, item, fields, required = false) => field(key, label, 'list', { item, fields, required })

export const dataSchemas = {
  friends: {
    title: '友情链接', noun: '友链', unique: 'id', fields: [
      required('id', '编号', 'number', { min: 0, step: 1 }), required('title', '名称'),
      required('siteurl', '站点地址', 'url'), required('imgurl', '头像地址', 'image'),
      required('desc', '简介', 'textarea'), { ...tags, required: true },
    ],
  },
  projects: {
    title: '开源项目', noun: '项目', unique: 'key', fields: [
      key, title, category, choice('phase', '阶段', { shipped: '已发布', building: '开发中', exploring: '探索中' }),
      required('summary', '项目简介', 'textarea'), required('technologies', '技术栈', 'tags'),
      field('website', '项目主页', 'url'), field('repository', '代码仓库', 'url'),
      cover, field('coverAlt', '封面说明'), icon, year, enable, featured,
    ],
  },
  devices: {
    title: '个人设备', noun: '设备', unique: 'id', fields: [
      id, name, required('brand', '品牌'), category,
      choice('status', '使用状态', { active: '主力', backup: '备用', archived: '已退役', wishlist: '心愿' }),
      year, required('specs', '主要规格'), icon, field('image', '设备图片', 'image'), link,
      { ...description, required: true },
      list('specDetails', '详细规格', '规格', [key, required('label', '规格名称'), required('value', '规格值')]),
      enable, featured,
    ],
  },
  games: {
    title: '游戏清单', noun: '游戏', unique: 'id', fields: [
      id, name, required('developer', '开发商'), category,
      choice('status', '游玩状态', { playing: '游玩中', completed: '已通关', backlog: '待玩', wishlist: '心愿' }),
      field('platform', '平台'), field('rating', '评分（满分 5）', 'number', { min: 0, max: 5, step: 0.5 }),
      field('hours', '游玩时长（小时）', 'number', { min: 0 }), year, icon, cover, link,
      tags, { ...description, required: true }, enable, featured,
    ],
  },
  skills: {
    title: '技能图谱', noun: '技能', unique: 'name', fields: [
      name, category, choice('level', '熟练度', { beginner: '入门', intermediate: '进阶', advanced: '熟练', expert: '精通' }),
      icon, description, enable,
    ],
  },
  timeline: {
    title: '时间线', noun: '事件', fields: [
      title, required('date', '日期', 'text', { placeholder: '例如 2026.08' }),
      field('subtitle', '副标题'), field('category', '分类', 'category'), field('location', '地点'), icon,
      description, field('highlights', '事件亮点', 'lines'), tags,
      list('links', '相关链接', '链接', [label, required('url', '链接地址', 'url'), icon]), enable, featured,
    ],
  },
  compass: {
    title: '站点罗盘', noun: '分组', unique: 'key', fields: [
      key, name, icon, field('blurb', '分组简介'),
      list('entries', '导航列表', '导航', [
        label, required('href', '链接地址', 'url'), field('note', '备注'), icon, field('image', '导航图片', 'image'),
      ], true),
    ],
  },
  anime: {
    title: '番剧收藏', noun: '番剧', fields: [
      title, required('year', '年份'),
      choice('status', '观看状态', { watching: '在看', completed: '看完', planned: '想看', onHold: '搁置', dropped: '弃看' }),
      required('rating', '评分（满分 10）', 'number', { min: 0, max: 10 }),
      field('studio', '制作公司'), link, cover, required('genres', '类型', 'tags'), description,
      group('progress', '观看进度', [
        required('watched', '已看集数', 'number', { min: 0, step: 1 }),
        required('total', '总集数', 'number', { min: 0, step: 1 }),
      ]),
      group('period', '播出时间', [
        required('start', '开始时间', 'text', { placeholder: 'YYYY-MM' }),
        required('end', '结束时间', 'text', { placeholder: 'YYYY-MM' }),
      ]),
      group('identity', '来源信息', [
        choice('provider', '来源', { local: '本地', bangumi: 'Bangumi', bilibili: '哔哩哔哩' }),
        field('sourceId', '来源 ID'), field('seasonId', '季度 ID'), field('subjectId', '条目 ID'),
      ]),
    ],
  },
  music: {
    title: '本地音乐', noun: '曲目', unique: 'id', fields: [
      field('title', '曲名'), field('artist', '歌手'), required('source', '音频地址', 'url'), field('album', '专辑'),
      field('id', '标识'), field('duration', '时长（秒）', 'number', { min: 0 }),
      cover, field('coverHD', '高清封面', 'image'), field('lyrics', '歌词', 'textarea'), field('translation', '歌词翻译', 'textarea'),
    ],
  },
}

function invalid(message) { throw Object.assign(new Error(message), { status: 400 }) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function checkText(value, path) {
  if (typeof value !== 'string' || value.length > 100000 || !value.isWellFormed() || value.includes('\0')) {
    invalid(`${path} 需要有效文本，最多 10 万字符。`)
  }
}
function checkAddress(value, path) {
  const url = value.trim()
  if (!url) return
  if (/[\u0000-\u001f\\]/u.test(url) || url.startsWith('//') ||
      (/^[a-z][a-z\d+.-]*:/i.test(url) && (!/^https?:\/\/[^/\s]/i.test(url) || !URL.canParse(url)))) {
    invalid(`${path} 请填写 http(s) 链接或站内路径。`)
  }
}
function checkFields(fields, value, original, path) {
  if (!record(value)) invalid(`${path} 格式错误。`)
  // Existing custom properties must survive edits exactly. Never accept new property names from a client.
  for (const key of new Set([...Object.keys(value), ...Object.keys(original ?? {})])) {
    if (fields.some(f => f.key === key)) continue
    if (!original || !Object.hasOwn(original, key) || !Object.hasOwn(value, key) || !equal(value[key], original[key])) {
      invalid(`${path} 不能修改自定义字段「${key}」。`)
    }
  }
  for (const f of fields) {
    const current = value[f.key]
    const previous = original?.[f.key]
    const label = `${path} / ${f.label}`
    if (current === undefined && !f.required) {
      if (f.type === 'group' && previous && Object.keys(previous).some(k => !f.fields.some(p => p.key === k))) {
        invalid(`${label} 含自定义字段，不能直接移除。`)
      }
      continue
    }
    if (original && previous !== undefined && equal(current, previous)) continue
    if (current === undefined || (f.required && typeof current === 'string' && !current.trim())) invalid(`请填写${label}。`)
    switch (f.type) {
      case 'list':
        if (!Array.isArray(current)) invalid(`${label} 应为列表。`)
        current.forEach((row, i) => checkFields(f.fields, row, previous?.[i], `${label} ${i + 1}`))
        break
      case 'group':
        checkFields(f.fields, current, previous, label)
        break
      case 'boolean':
        if (typeof current !== 'boolean') invalid(`${label} 应为开关。`)
        break
      case 'number':
        if (!Number.isFinite(current) || current < f.min || current > (f.max ?? Number.MAX_SAFE_INTEGER) ||
            (f.step && !Number.isInteger(current / f.step))) invalid(`${label} 数值不符合要求。`)
        break
      case 'tags':
      case 'lines':
        if (!Array.isArray(current)) invalid(`${label} 应为文本列表。`)
        current.forEach(item => checkText(item, label))
        break
      default:
        checkText(current, label)
        if (f.type === 'select' && !Object.hasOwn(f.options, current)) invalid(`${label} 选项无效。`)
        if (f.type === 'url' || f.type === 'image') checkAddress(current, label)
    }
  }
}

export function validateItems(kind, items, originals) {
  if (!Object.hasOwn(dataSchemas, kind) || !Array.isArray(items)) invalid('无效的数据类型。')
  const { fields, unique } = dataSchemas[kind]
  const used = new Set()
  for (const [i, value] of items.entries()) {
    const path = `第 ${i + 1} 项`
    const original = originals[i]
    if (!original || !equal(value, original)) {
      checkFields(fields, value, original, path)
      if (kind === 'anime' && value.progress?.total && value.progress.watched > value.progress.total) {
        invalid(`${path} 已看集数不能超过总集数。`)
      }
    }
    if (!unique || value[unique] === undefined) continue
    const key = String(value[unique]).trim()
    if (used.has(key)) invalid(`${path} 的${fields.find(f => f.key === unique).label}「${key}」已存在。`)
    used.add(key)
  }
}
