<script setup>
import { computed } from 'vue';

const props = defineProps({
  username: { type: String, default: '' },
});

const avatarLetter = computed(() => {
  const name = props.username.trim();
  return name ? name[0].toUpperCase() : '';
});
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/" aria-label="活点地图">
        <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <path d="M11.4 20.6 L20.6 11.4" stroke="#6965db" stroke-width="4.6" stroke-linecap="round" />
          <circle cx="9" cy="23" r="5.6" stroke="currentColor" stroke-width="3" />
          <circle cx="23" cy="9" r="5.6" stroke="currentColor" stroke-width="3" />
        </svg>
        <span>活点地图</span>
      </a>
      <div class="topbar-right">
        <span v-if="username" class="user-chip" :title="username">
          <span class="avatar-dot" aria-hidden="true">{{ avatarLetter }}</span>
          <span class="uname">{{ username }}</span>
        </span>
        <slot />
      </div>
    </div>
  </header>
</template>
