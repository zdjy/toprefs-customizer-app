import { createRouter, createWebHistory } from 'vue-router'
import StatusView from '@/views/StatusView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'status',
      component: StatusView,
      meta: { title: '本机运行状态' },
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
