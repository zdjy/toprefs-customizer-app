export interface NavigationItem {
  id: string
  label: string
  /** 已实现页面才有 to；预留入口只显示名称与“未开放”，不渲染链接。 */
  to?: string
}

export const mainNavigation: NavigationItem[] = [
  { id: 'products', label: '全部商品', to: '/products' },
  { id: 'designs', label: '我的设计', to: '/my-designs' },
  { id: 'trash', label: '我的回收站' },
  { id: 'admin', label: '后台' },
]
