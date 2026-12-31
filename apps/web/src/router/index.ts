import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '../views/islands/HomeView.vue'

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
      meta: { title: '云海邮局 · 手机飞行棋' },
    },
    {
      path: '/create',
      name: 'create-room',
      component: () => import('../views/islands/CreateRoomView.vue'),
      meta: { title: '创建好友房 · 云海邮局' },
    },
    {
      path: '/practice',
      name: 'practice',
      component: () => import('../views/islands/PracticeView.vue'),
      meta: { title: '单机试飞 · 云海邮局' },
    },
    {
      path: '/r/:code',
      name: 'room',
      component: () => import('../views/islands/RoomView.vue'),
      meta: { title: '好友航班 · 云海邮局' },
    },
    {
      path: '/trade',
      name: 'trade-home',
      component: () => import('../views/trade/TradeHomeView.vue'),
      meta: { title: '空港商会 · 大富翁 × 飞行器' },
    },
    {
      path: '/trade/play',
      name: 'trade-play',
      component: () => import('../views/trade/TradeGameView.vue'),
      meta: { title: '经营航图 · 空港商会' },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

router.afterEach((to) => {
  if (typeof document !== 'undefined' && typeof to.meta?.title === 'string') {
    document.title = to.meta.title
  }
})
