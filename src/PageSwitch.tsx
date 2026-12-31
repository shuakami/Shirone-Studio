import { useState } from 'react'
import { BookOpenText, Braces, CircleAlert, Compass, Eye, EyeOff, FileCog, FolderGit2, Gamepad2,
  History, Link2, LoaderCircle, MessagesSquare, MonitorSmartphone, Music2, Tv, type LucideIcon } from 'lucide-react'
import { api, post, writing } from './api'
import { useCloud } from './Cloud'
import { useConfirm } from './Confirm'
import './page-switch.css'

export type PageState = { kind:string; enabled:boolean; revision:string|null }
export const pageIcons:Record<string,LucideIcon> = {
  friends:Link2, projects:FolderGit2, devices:MonitorSmartphone, games:Gamepad2, skills:Braces,
  timeline:History, compass:Compass, anime:Tv, music:Music2, series:BookOpenText, moments:MessagesSquare,
}
export const pageNames:Record<string,string> = {
  projects:'开源项目', devices:'个人设备', games:'游戏清单', skills:'技能图谱',
  timeline:'时间线', anime:'番剧收藏', series:'系列文章', music:'侧栏音乐播放器', moments:'动态（说说）',
}

export function usePageSwitch(notify:(message:string)=>void, update:(next:PageState, previous?:string|null)=>void) {
  const cloud = useCloud()
  const confirm = useConfirm()
  const [pending,setPending] = useState('')
  const [problem,setProblem] = useState<{kind:string;message:string}>()
  const readOnly = !!cloud && (!cloud.workspace.writable || !!cloud.expired || cloud.leaving)

  // Reload only the configuration on conflict. The data editor and settings forms may have drafts.
  async function refresh(kind:string) {
    if (pending) return
    setPending(kind)
    try {
      const states = await api<PageState[]>('/api/page-switches')
      const next = states.find(item=>item.kind===kind)
      if (!next) throw new Error(`config/${kind}.yaml 中没有可用的开关。`)
      update(next)
      setProblem(undefined)
      notify('已重新读取'+pageNames[kind]+'开关')
    } catch (e) { setProblem({kind,message:(e as Error).message}) }
    finally { setPending('') }
  }

  async function toggle({kind,enabled,revision}:PageState) {
    if (pending || readOnly || writing()) return
    const name = pageNames[kind]
    const action = enabled?'关闭':'开启'
    const effect = kind==='music' ? `侧栏将${enabled?'隐藏':'显示'}音乐播放器。`
      : kind==='series' ? `系列页面和文章中的系列卡片将一并${action}。`
      : enabled ? '访客将无法访问该页面，已有数据会保留。' : '访客可访问该页面，导航栏入口需单独配置。'
    if (!await confirm({
      tone:enabled?'warning':'primary', icon:enabled?EyeOff:Eye,
      title:`${action}「${name}」？`,
      message:<>重新构建后，{effect}本次只保存开关。</>,
      details:<div className="confirm-file"><FileCog size={18}/><div>
        <strong>config/{kind}.yaml</strong>
        <small>{cloud?<>提交到 <bdi>{cloud.workspace.fullName}</bdi> · <bdi>{cloud.workspace.branch}</bdi></>:'写入本地内容库'}</small>
      </div></div>,
      accept:cloud?`${action}并提交`:`确认${action}`,
    })) return
    setPending(kind)
    setProblem(undefined)
    try {
      const saved = await post<PageState>('/api/page-switches',{kind,revision,enabled:!enabled})
      update(saved, revision)
      notify(`${name}已${action}${cloud?`，已提交到 ${cloud.workspace.branch}`:''}`)
    } catch (e) { setProblem({kind,message:(e as Error).message}) }
    finally { setPending('') }
  }
  const error = problem && <div role="alert" className="rs-error switch-error">
    <CircleAlert size={16}/><span>{pageNames[problem.kind]}：{problem.message}</span>
    <button type="button" className="btn" disabled={!!pending} onClick={()=>refresh(problem.kind)}>刷新开关</button>
  </div>
  return {pending,readOnly,toggle,error,clearError:()=>setProblem(undefined)}
}

type Props = {page:PageState; control:ReturnType<typeof usePageSwitch>; disabled:boolean; showStatus?:boolean}
export function PageSwitch({page,control,disabled,showStatus}:Props) {
  const {kind,enabled} = page
  const loading = control.pending===kind
  const label = pageNames[kind]
  return <button type="button" role="switch" aria-label={label} aria-checked={enabled} aria-busy={loading}
    title={control.readOnly?'只读':`${enabled?'关闭':'开启'}${label}`} className="page-switch"
    disabled={control.readOnly || disabled || !!control.pending} onClick={()=>control.toggle(page)}>
    {showStatus && <span className="switch-status">{kind==='music'?'播放器':'页面'}{enabled?'已开启':'已关闭'}</span>}
    <span className="switch-track"><span>{loading && <LoaderCircle size={12} className="spin"/>}</span></span>
  </button>
}
