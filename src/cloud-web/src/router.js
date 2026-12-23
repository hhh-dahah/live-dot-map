import { createRouter, createWebHashHistory } from 'vue-router';
import LoginView from './views/LoginView.vue';
import RegisterView from './views/RegisterView.vue';
import MapsView from './views/MapsView.vue';

const routes = [
  { path: '/', redirect: '/maps' },
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { title: '登录 · 活点地图' },
  },
  {
    path: '/register',
    name: 'register',
    component: RegisterView,
    meta: { title: '注册 · 活点地图' },
  },
  {
    path: '/maps',
    name: 'maps',
    component: MapsView,
    meta: { title: '我的地图 · 活点地图' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/maps' },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

router.afterEach((to) => {
  if (to.meta?.title) {
    document.title = String(to.meta.title);
  }
});
