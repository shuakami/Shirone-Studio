import { CloudNotice, useCloud } from './Cloud';
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ChevronRight, CircleUserRound, Copy, Globe, ImagePlus, Images, Info, Megaphone, MessagesSquare, Navigation, PanelsTopLeft, Plus, Save, Search, Trash2, Upload, X } from 'lucide-react';
import { api, imageUrl } from './api';
import { PageSwitch, pageIcons, pageNames, usePageSwitch, type PageState } from './PageSwitch';
import './resources.css';

type Notify = (text: string) => void;
type Media = { path: string; url: string; size: number; mtime: number };
type Favicon = { src: string; theme?: 'light'|'dark'; sizes?: string };
type Fields = Record<string, string | boolean | Favicon[]>;
type Settings = { path: string; revision: string|null; fields: Fields; error?: string };

function message(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试。';
}

function useList<T>(url: string) {
  const [data, setData] = useState<T[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<T[]>(url, { signal: controller.signal }).then(items => {
      if (!controller.signal.aborted) setData(items);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(message(reason));
    });
    return () => controller.abort();
  }, [url, attempt]);
  const retry = () => { setError(''); setAttempt(n => n + 1); };
  const status = error ? <ErrorNotice text={error} retry={retry} />
    : !data && <p className="rs-state" role="status">正在加载…</p>;
  return { data, setData, status };
}

function ErrorNotice({ text, retry }: { text: string; retry?: () => void }) {
  return <div className="rs-error" role="alert">
    <AlertCircle size={17} /><span>{text}</span>
    {retry && <button type="button" className="btn" onClick={retry}>重试</button>}
  </div>;
}

function fileSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

export function MediaPanel({ notify, onPick }: { notify: Notify; onPick?: (url: string) => void }) {
  const cloud = useCloud();
  const readOnly = !!cloud && (!cloud.workspace.writable || !!cloud.expired || cloud.leaving);
  const { data, setData, status } = useList<Media>('/api/media');
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const query = search.trim().toLowerCase();
  const matches = data?.filter(item => item.path.slice(7).toLowerCase().includes(query));

  async function upload(files: File[]) {
    if (readOnly || !files.length || uploading) return;
    setUploading(true);
    setError('');
    const failures: string[] = [];
    for (const file of files) {
      try {
        if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('图片不能为空或超过 10 MB。');
        const uploaded = await api<Media>(`/api/media?name=${encodeURIComponent(file.name)}`, {
          method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file,
        });
        setData(prev => [uploaded, ...(prev ?? [])]);
        setSearch('');
      } catch (reason) {
        failures.push(`${file.name}：${message(reason)}`);
      }
    }
    setUploading(false);
    setError(failures.join('\n'));
    const count = files.length - failures.length;
    if (count) notify(`已上传 ${count} 张图片${cloud ? `并提交到 ${cloud.workspace.branch}` : ''}`);
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setError('');
      notify('已复制图片路径');
    } catch {
      setError(`无法访问剪贴板，请手动复制：${url}`);
    }
  }

  return <section className="rs-panel">
    <div className="rs-header">
      {onPick ? <h2>选择图片</h2> : <h1 className="page-title">媒体库</h1>}
      {!readOnly && <><input ref={input} type="file" multiple hidden accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.ico"
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          void upload(files);
        }} />
      <button type="button" className="btn primary" disabled={!data || uploading} onClick={() => input.current?.click()}>
        <Upload size={16} />{uploading ? '上传中…' : cloud ? '上传并提交' : '上传图片'}
      </button></>}
    </div>
    {onPick && cloud && <CloudNotice/>}
    {status}
    {data && <div className="rs-tools">
      <label className="rs-search"><Search size={16} />
        <input type="search" placeholder="搜索文件名或目录" aria-label="搜索文件名或目录" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <span>{query ? `找到 ${matches?.length} 张` : `共 ${data.length} 张`} · 单张不超过 10 MB</span>
    </div>}
    {error && <ErrorNotice text={error} />}
    {matches?.length === 0 && <div className="rs-state">
      <Images size={30} strokeWidth={1.5} />{query ? '没有匹配的图片' : '还没有图片，上传后就能在文章中使用。'}
      {query && <button type="button" className="btn" onClick={() => setSearch('')}>清空搜索</button>}
    </div>}
    <div className="rs-grid">
      {matches?.map(item => {
        const name = item.path.split('/').pop();
        const src = imageUrl(item.path);
        const thumb = <img src={src} alt={name} loading="lazy" />;
        return <div className="rs-tile" key={item.path}>
          {onPick ? <button type="button" className="rs-thumb" onClick={() => onPick(item.url)}>{thumb}</button>
            : <a className="rs-thumb" href={src} target="_blank" rel="noopener noreferrer" title="查看原图">{thumb}</a>}
          <div className="rs-caption">
            <div title={item.url}><strong>{name}</strong><small>{fileSize(item.size)}</small></div>
            {onPick ? <button type="button" className="btn" onClick={() => onPick(item.url)} aria-label={`插入 ${name}`}><ImagePlus size={15} />插入</button>
              : <button type="button" className="btn" onClick={() => copy(item.url)} aria-label={`复制 ${name} 的路径`} title="复制图片路径"><Copy size={15} /></button>}
          </div>
        </div>;
      })}
    </div>
  </section>;
}

type Field = { key: string; label: string; type?: 'checkbox' | 'textarea' | 'url'; placeholder?: string; required?: boolean; half?: boolean };
const groups: Record<string, { title: string; icon: typeof Globe; inputs: Field[] }> = {
  'config/site.yaml': { title: '基本信息', icon: Globe, inputs: [
    { key: 'title', label: '站点标题', required: true, half: true },
    { key: 'subtitle', label: '副标题', half: true },
    { key: 'site', label: '站点地址', type: 'url', placeholder: 'https://example.com', required: true, half: true },
    { key: 'lang', label: '语言', placeholder: 'zh-CN', required: true, half: true },
  ] },
  'config/profile.yaml': { title: '个人资料', icon: CircleUserRound, inputs: [
    { key: 'name', label: '昵称', required: true, half: true },
    { key: 'avatar', label: '头像地址', placeholder: '图片路径或完整网址', half: true },
    { key: 'bio', label: '个人简介', type: 'textarea' },
  ] },
  'config/announcement.yaml': { title: '站点公告', icon: Megaphone, inputs: [
    { key: 'title', label: '公告标题' },
    { key: 'content', label: '公告内容', type: 'textarea' },
    { key: 'closable', label: '允许访客关闭公告', type: 'checkbox' },
  ] },
  'config/moments.yaml': { title: '动态页', icon: MessagesSquare, inputs: [
    { key: 'title', label: '动态页标题', placeholder: '动态' },
    { key: 'description', label: '动态页描述', type: 'textarea', placeholder: '使用主题默认描述' },
  ] },
  'config/nav-bar.yaml': { title: '博客导航', icon: Navigation, inputs: [
    { key: 'moments', label: '显示动态入口', type: 'checkbox' },
    { key: 'series', label: '显示系列入口', type: 'checkbox' },
  ] },
};

type SettingsProps = { notify: Notify; onDirty: (dirty: boolean) => void; openPage: (kind: string) => void };
export function SettingsPanel({ notify, onDirty, openPage }: SettingsProps) {
  const cloud = useCloud();
  const { data, setData, status } = useList<Settings>('/api/settings');
  const pages = useList<PageState>('/api/page-switches');
  const switches = usePageSwitch(notify, (next, previous) => {
    pages.setData(current => current && (current.some(item => item.kind === next.kind)
      ? current.map(item => item.kind === next.kind ? next : item) : [...current, next]));
    if (next.kind === 'moments' && previous !== undefined) {
      setData(current => current?.map(item => item.path === 'config/moments.yaml' && item.revision === previous
        ? {...item, revision: next.revision} : item) ?? null);
    }
  });
  const { readOnly } = switches;
  const [drafts, setDrafts] = useState<Record<string, Fields>>({});
  const [saving, setSaving] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const picker = useRef<HTMLDialogElement>(null);
  const [pick, setPick] = useState<((url:string)=>void)>();
  const dirty = Object.keys(drafts).length > 0;
  useEffect(() => { onDirty(dirty); }, [onDirty, dirty]);

  function change(item: Settings, update?: Fields) {
    setDrafts(current => {
      const next = { ...current };
      const fields = { ...(current[item.path] ?? item.fields), ...update };
      if (update && Object.keys(fields).some(key => changed(item,key,fields[key]))) next[item.path] = fields;
      else delete next[item.path];
      return next;
    });
    setErrors(current => ({ ...current, [item.path]: '' }));
  }

  function changed(item:Settings, key:string, value:Fields[string]) {
    const original = item.fields[key] ?? (key === 'favicon' ? [] : '');
    return JSON.stringify(original) !== JSON.stringify(value);
  }

  async function save(item: Settings) {
    const { path } = item;
    if (readOnly || saving || switches.pending || !drafts[path]) return;
    setSaving(path);
    try {
      const saved = await api<Settings>('/api/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...item, fields: Object.fromEntries(Object.entries(drafts[path]).filter(([key,val])=>changed(item,key,val))) }),
      });
      setData(current => current?.map(entry => entry.path === path ? saved : entry) ?? null);
      if (path === 'config/moments.yaml') {
        pages.setData(current => current && (item.revision === null
          ? [...current, {kind:'moments',enabled:true,revision:saved.revision}]
          : current.map(row => row.kind === 'moments' ? {...row,revision:saved.revision} : row)));
      }
      change(item);
      notify(`${groups[path]?.title ?? '设置'}${cloud ? `已提交到 ${cloud.workspace.branch}` : '已保存'}`);
    } catch (reason) {
      setErrors(current => ({ ...current, [path]: message(reason) }));
    } finally {
      setSaving('');
    }
  }

  function imageField(label:string, value:string, update:(url:string)=>void, required=false) {
    let preview = '';
    if (/^\/(?!\/).+\.(?:png|jpe?g|webp|gif|avif|ico)(?:[?#].*)?$/i.test(value)) {
      try { preview = imageUrl('public' + decodeURIComponent(value.split(/[?#]/)[0])); } catch { /* incomplete address */ }
    }
    return <div className="rs-image-field">
      <span className="rs-image-preview">{preview ? <img src={preview} alt=""/> : <Images size={17}/>}</span>
      <input aria-label={label} value={value} required={required} placeholder="/images/icon.png 或 https://…" onChange={e=>update(e.target.value)}/>
      <button type="button" className="btn" title={'选择'+label} aria-label={'选择'+label} onClick={()=>{
        setPick(()=>update);
        picker.current?.showModal();
      }}><ImagePlus size={16}/></button>
    </div>;
  }

  function faviconEditor(item:Settings, fields:Fields) {
    const icons = Array.isArray(fields.favicon) ? fields.favicon : [];
    function edit(index:number, patch:Partial<Favicon>) {
      const next = {...icons[index],...patch};
      if (!next.theme) delete next.theme;
      if (!next.sizes) delete next.sizes;
      change(item,{favicon: icons.map((icon,i)=>i===index ? next : icon)});
    }
    return <div className="rs-branding">
      <div className="rs-switch-head">
        <h3>浏览器标签页图标 · Favicon</h3>
        {!readOnly && <button type="button" className="btn" onClick={()=>change(item,{favicon:[...icons,{src:''}]})}><Plus size={15}/>添加图标</button>}
      </div>
      {!icons.length && <small>当前使用主题默认图标。可添加通用图标，或分别设置浅色和深色版本。</small>}
      {icons.map((icon,index)=><div className="rs-favicon" key={index}>
        {imageField(`图标地址 ${index+1}`,icon.src,src=>edit(index,{src}),true)}
        <div className="rs-icon-options">
          <select aria-label={`图标主题 ${index+1}`} value={icon.theme ?? ''} onChange={e=>edit(index,{theme:e.target.value as Favicon['theme']})}>
            <option value="">通用</option><option value="light">浅色</option><option value="dark">深色</option>
          </select>
          <input aria-label={`图标尺寸 ${index+1}`} value={icon.sizes ?? ''} placeholder="尺寸（可选）如 32x32" onChange={e=>edit(index,{sizes:e.target.value})}/>
          {!readOnly && <button title="移除图标" aria-label={`移除图标 ${index+1}`} type="button" className="icon-button" onClick={()=>change(item,{favicon:icons.filter((_,i)=>i!==index)})}><Trash2 size={16}/></button>}
        </div>
      </div>)}
    </div>;
  }

  function form(path: string) {
    const item = data?.find(entry => entry.path === path);
    if (!item) return null;
    const group = groups[path];
    if (item.error) return <ErrorNotice text={`${group.title}：${item.error}`}/>;
    const Icon = group.icon;
    const fields = drafts[path] ?? item.fields;
    const className = path === 'config/site.yaml' ? 'rs-card rs-basic' : 'rs-card';
    return <form className={className} onSubmit={event => { event.preventDefault(); void save(item); }}>
      <h2><Icon size={18} />{group.title}</h2>
      <fieldset disabled={readOnly || saving === path} aria-label={group.title}>
        {group.inputs.map(({ key, label, type, placeholder, required, half }) => {
          const update = (value: string | boolean) => change(item, { [key]: value });
          if (type === 'checkbox') return <label className="rs-check" key={key}>
            <input type="checkbox" checked={fields[key] === true} onChange={event => update(event.target.checked)} />{label}
          </label>;
          const value = String(fields[key] ?? '');
          if (key === 'avatar') return <div className="rs-avatar-field" key={key}>头像地址
            {imageField(label,value,avatar=>change(item,{avatar}))}</div>;
          return <label key={key} className={half ? 'rs-half' : ''}>
            <span>{label}{required && <b aria-hidden="true"> *</b>}</span>
            {type === 'textarea' ? <textarea rows={3} placeholder={placeholder} value={value} onChange={event => update(event.target.value)} />
              : <input type={type ?? 'text'} required={required} placeholder={placeholder} value={value} onChange={event => update(event.target.value)} />}
          </label>;
        })}
        {path === 'config/site.yaml' && faviconEditor(item,fields)}
      </fieldset>
      {path === 'config/nav-bar.yaml' && <p className="rs-switch-note">入口同时用于顶栏和手机菜单。关闭页面时主题会自动隐藏对应入口。</p>}
      {path === 'config/moments.yaml' && <p className="rs-switch-note">对应 /moments/。留空或使用 $t: 开头的主题词条可沿用多语言文案。动态正文和配图在「动态（说说）」中编辑。</p>}
      {errors[path] && <ErrorNotice text={errors[path]} />}
      {!readOnly && <div className="rs-actions">
        {drafts[path] && <button type="button" className="btn" disabled={saving === path} onClick={() => change(item)}>撤销更改</button>}
        <button type="submit" className="btn primary" disabled={!!saving || !!switches.pending || !drafts[path]}><Save size={15} />{saving === path ? '保存中…' : cloud ? `保存并提交${group.title}` : `保存${group.title}`}</button>
      </div>}
    </form>;
  }

  const items = [...(pages.data ?? [])];
  if (pages.data && !items.some(row=>row.kind==='moments') && data?.some(row=>row.path==='config/moments.yaml' && row.revision===null)) {
    items.push({kind:'moments',enabled:true,revision:null});
  }
  const count = items.filter(item => item.enabled).length;
  return <section className="rs-panel rs-settings">
    <h1 className="page-title">站点设置</h1>
    {status}
    <div className="rs-settings-grid">
      <div className="rs-settings-column">
        {form('config/site.yaml')}
        {form('config/profile.yaml')}
        {form('config/announcement.yaml')}
      </div>
      <div className="rs-settings-column">
        <section className="rs-card rs-switches" aria-label="页面与组件">
          <div className="rs-switch-head">
            <h2><PanelsTopLeft size={18} />页面与组件</h2>
            {!!items.length && <span>已开启 {count} / {items.length}</span>}
          </div>
          {pages.status}
          {switches.error}
          {pages.data && !items.length && <p className="rs-switch-note">当前内容库没有可用的页面开关。</p>}
          {!!items.length && <>
            <div className="rs-switch-list">
              {items.map(item => {
                const { kind, enabled } = item;
                const Icon = pageIcons[kind];
                const label = pageNames[kind];
                return <div key={kind} className="rs-switch-row" data-enabled={enabled}>
                  <button type="button" className="rs-switch-link" aria-label={`管理${label}内容`}
                    title={`管理${label}内容`} onClick={() => openPage(kind)}>
                    <span className="rs-switch-icon"><Icon size={18} /></span>
                    <span>{label}<small>{kind === 'music' ? '侧栏组件' : `/${kind}/`}</small></span>
                    <ChevronRight size={14} />
                  </button>
                  <PageSwitch page={item} control={switches} disabled={!!saving} />
                </div>;
              })}
            </div>
            <p className="rs-switch-note"><Info size={15} />{readOnly ? '当前仓库只读，可点击名称查看内容。'
              : `开关单独${cloud ? '提交' : '保存'}，站点重新构建后生效。`}</p>
          </>}
        </section>
        {form('config/nav-bar.yaml')}
        {form('config/moments.yaml')}
      </div>
    </div>
    <dialog className="picker" ref={picker} onClose={()=>setPick(undefined)} onClick={e=>{if (e.target === e.currentTarget) picker.current?.close()}}>
      <div><button type="button" className="icon-button picker-x" aria-label="关闭媒体库" onClick={()=>picker.current?.close()}><X size={19}/></button>
        {pick && <MediaPanel notify={notify} onPick={url=>{pick(url);picker.current?.close();}}/>}
      </div>
    </dialog>
  </section>;
}
