// utils/auth.ts — 登录态管理：会话缓存 + 页面准入守卫（M1 最小实现）
import { STORAGE_KEY_SESSION } from './config'
import { login } from '../services/user'

const app = () => getApp<{ globalData: { session: ISession | null } }>()

function readLocalSession(): ISession | null {
  try {
    return (wx.getStorageSync(STORAGE_KEY_SESSION) as ISession) || null
  } catch {
    return null
  }
}

function saveLocalSession(session: ISession): void {
  try {
    wx.setStorageSync(STORAGE_KEY_SESSION, session)
  } catch {
    // 存储失败不影响内存缓存
  }
  app().globalData.session = session
}

/**
 * 取会话：本地缓存 → 云函数 login（静默登录/建档）。
 * 云调用失败时抛错给调用方（守卫只 toast，不误跳转）。
 */
export async function ensureSession(): Promise<ISession> {
  const local = app().globalData.session || readLocalSession()
  if (local) {
    // 本地缓存命中也要回填内存缓存：detail/chat/me 等页面直接读 globalData.session，
    // 冷启动后若只走 storage 路径，globalData 会一直是 null（mine 态判定会错）
    app().globalData.session = local
    return local
  }
  const session = await login()
  saveLocalSession(session)
  return session
}

/** 邀请码通过 / 资料更新后刷新本地会话，避免整段重登 */
export function patchSession(patch: Partial<ISession>): void {
  const current = app().globalData.session || readLocalSession()
  if (!current) return
  saveLocalSession({ ...current, ...patch })
}

/** 清空本地会话（「我的」页重置入口用，重新走首次进入流程） */
export function clearSession(): void {
  try {
    wx.removeStorageSync(STORAGE_KEY_SESSION)
  } catch {
    // 忽略
  }
  app().globalData.session = null
}

/**
 * 页面守卫：未准入 → 跳转邀请码页。
 * 返回会话；null = 已重定向或云调用失败（页面无需继续渲染业务数据）。
 * 云开发未就绪（未开通环境/未部署函数）时不跳转，仅提示错误，避免死循环。
 */
export async function requireAdmitted(): Promise<ISession | null> {
  let session: ISession
  try {
    session = await ensureSession()
  } catch (err) {
    wx.showToast({ title: extractErr(err), icon: 'none' })
    return null
  }
  if (!session.admitted) {
    // 防重入：守卫页已在邀请码流程中则不再跳
    const stack = getCurrentPages()
    const top = stack[stack.length - 1]
    if (top && top.route === 'pages/login/login') return null
    wx.reLaunch({ url: '/pages/login/login' })
    return null
  }
  return session
}

function extractErr(err: unknown): string {
  const msg = (err as { errMsg?: string })?.errMsg || ''
  return msg.length > 30 ? '云调用失败，请先完成 SETUP.md 初始化' : msg || '云调用失败'
}
