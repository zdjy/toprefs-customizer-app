import { createRouter, createWebHistory } from 'vue-router'
import StatusView from '@/views/StatusView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/admin/:section(designs|products|editing-policies|administrators|limits|operation-records)',
      name: 'admin',
      component: () => import('@/views/admin/AdminView.vue'),
      meta: { title: '管理后台', fullBleed: true },
    },
    {
      path: '/',
      name: 'status',
      component: StatusView,
      meta: { title: '本机运行状态' },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { title: '账号登录', workbench: true },
    },
    {
      path: '/products',
      name: 'products',
      component: () => import('@/views/ProductsView.vue'),
      meta: { title: '选择练习模板' },
    },
    {
      path: '/my-designs',
      name: 'my-designs',
      component: () => import('@/views/MyDesignsView.vue'),
      meta: { title: '我的设计', fullBleed: true },
    },
    {
      path: '/my-designs/:designId',
      name: 'saved-design',
      component: () => import('@/views/editor/EditorView.vue'),
      meta: { title: '我的设计', workbench: true },
    },
    {
      path: '/editor/:productId',
      name: 'editor',
      component: () => import('@/views/editor/EditorView.vue'),
      meta: { title: '游客平面设计', workbench: true },
    },
    {
      path: '/technical/operation-status',
      name: 'operation-status',
      component: () => import('@/views/OperationStatusView.vue'),
      meta: { title: '核实控制操作' },
    },
    {
      path: '/technical/text-output',
      name: 'text-output',
      component: () => import('@/views/TextOutputView.vue'),
      meta: { title: '文字与尺寸技术检查' },
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
      meta: { title: '页面不存在' },
    },
  ],
})

router.afterEach(to => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : '鼎裁商品设计平台'
  document.title = `${title} · 鼎裁商品设计平台`
})
