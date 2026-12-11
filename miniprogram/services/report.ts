// services/report.ts — 举报域服务
import { callCloud } from '../utils/cloud'

export function createReport(itemId: string, reason: string): Promise<ICloudResult<{ autoHidden: boolean }>> {
  return callCloud('report', { action: 'create', itemId, reason })
}

export function myReports(): Promise<ICloudResult<{ reports: IReport[] }>> {
  return callCloud('report', { action: 'mine' })
}
