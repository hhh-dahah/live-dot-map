<script setup>
import { computed } from 'vue';
import { isOnlineEnv } from '../../../web/env.mjs';

const props = defineProps({
  username: { type: String, default: '' },
});

const avatarLetter = computed(() => {
  const name = props.username.trim();
  return name ? name[0].toUpperCase() : '';
});
const online = isOnlineEnv();
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <span class="brand">
        <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M11.4 20.6 L20.6 11.4" stroke="var(--accent)" stroke-width="4.6" stroke-linecap="round" />
          <circle cx="9" cy="23" r="5.6" stroke="currentColor" stroke-width="3" />
          <circle cx="23" cy="9" r="5.6" stroke="currentColor" stroke-width="3" />
        </svg>
        <span>活点地图</span>
      </span>
      <div class="topbar-right">
        <a v-if="online" class="btn home-link" href="/" aria-label="首页">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />
          </svg>
          <span>首页</span>
        </a>
        <span v-if="username" class="user-chip" :title="username">
          <span class="avatar-dot" aria-hidden="true">{{ avatarLetter }}</span>
          <span class="uname">{{ username }}</span>
        </span>
        <slot />
      </div>
    </div>
  </header>
</template>
