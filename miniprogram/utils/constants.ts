// 共享常量：分类/新旧/面交地点/举报原因（TONG-54 §3.5 / §3.3 / §4.4）
// 分类前端写死（L0 约定）；首页筛选条 = 全部 + 9 分类 + 尾部「免费」快捷筛选
// 发布 picker = 9 项（CTO 裁定：剔除「全部」与「免费」）

export const PUBLISH_CATEGORIES = ['数码', '家电家具', '母婴玩具', '图书文具', '服饰鞋包', '运动户外', '厨房用品', '日用杂货', '其他']

// 首页筛选 chips = 全部 + 9 分类 + 免费
export const FILTER_CHIPS = ['全部', ...PUBLISH_CATEGORIES, '免费']

// 新旧程度 4 档
export const CONDITIONS: ICondition[] = ['全新', '九成新', '八成新', '明显使用']

// 面交预设地点（§4.4，支持自定义输入）
export const MEET_PLACES = ['小区南门岗亭', '小区北门', '快递柜', '中心花园', '物业前台']

// 举报原因 5 项（§4.3）
export const REPORT_REASONS = ['虚假信息', '违禁品', '描述与实物不符', '已卖出未标记', '其他']
