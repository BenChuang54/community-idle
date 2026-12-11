// services/admin.ts — 管理域服务（服务端按管理员白名单守卫）
import { callCloud } from '../utils/cloud'

export function adminReports(): Promise<ICloudResult<{ reports: IReport[] }>> {
  return callCloud('admin', { action: 'reports' })
}

export function adminOffShelf(itemId: string): Promise<ICloudResult<null>> {
  return callCloud('admin', { action: 'offShelf', itemId })
}

export function adminDismiss(reportId: string): Promise<ICloudResult<null>> {
  return callCloud('admin', { action: 'dismissReport', reportId })
}

export function adminOffList(): Promise<ICloudResult<{ items: IItem[] }>> {
  return callCloud('admin', { action: 'offList' })
}

export function adminRestore(itemId: string): Promise<ICloudResult<null>> {
  return callCloud('admin', { action: 'restore', itemId })
}

export function adminBan(openid: string): Promise<ICloudResult<null>> {
  return callCloud('admin', { action: 'ban', openid })
}

export function adminUnban(openid: string): Promise<ICloudResult<null>> {
  return callCloud('admin', { action: 'unban', openid })
}

export function adminBanList(): Promise<ICloudResult<{ users: (Partial<ISession> & { _id: string; openid: string; status: string; updatedAt: number })[] }>> {
  return callCloud('admin', { action: 'banList' })
}
