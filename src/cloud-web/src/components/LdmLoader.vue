<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps({
  showDelayMs: { type: Number, default: 450 },
  wakeDelayMs: { type: Number, default: 3000 },
  slowDelayMs: { type: Number, default: 15000 },
});

const emit = defineEmits(['retry']);

const phase = ref('idle'); // idle | loading | wake | slow
const timers = [];

onMounted(() => {
  timers.push(setTimeout(() => { phase.value = 'loading'; }, props.showDelayMs));
  timers.push(setTimeout(() => { phase.value = 'wake'; }, props.wakeDelayMs));
  timers.push(setTimeout(() => { phase.value = 'slow'; }, props.slowDelayMs));
});

onBeforeUnmount(() => {
  for (const id of timers) clearTimeout(id);
  timers.length = 0;
});
</script>

<template>
  <section v-if="phase !== 'idle'" class="state-card" aria-busy="true">
    <div class="ldm-loader" role="status" aria-live="polite">
      <svg class="ldm-loader-svg" viewBox="0 0 240 76" fill="none" aria-hidden="true">
        <path class="ldm-route-base" d="M26 48 C 68 12, 92 64, 120 38 S 176 14, 214 34" />
        <path class="ldm-route-lit" d="M26 48 C 68 12, 92 64, 120 38 S 176 14, 214 34" />

        <g transform="translate(46 31) rotate(-24)">
          <g class="ldm-step ldm-step-1"><ellipse cx="0" cy="-2" rx="4.2" ry="2.8" /><circle cx="-6" cy="-1.2" r="1.7" /></g>
        </g>
        <g transform="translate(64 36) rotate(22)">
          <g class="ldm-step ldm-step-2"><ellipse cx="0" cy="2" rx="4.2" ry="2.8" /><circle cx="-6" cy="1.2" r="1.7" /></g>
        </g>
        <g transform="translate(83 43) rotate(28)">
          <g class="ldm-step ldm-step-3"><ellipse cx="0" cy="-2" rx="4.2" ry="2.8" /><circle cx="-6" cy="-1.2" r="1.7" /></g>
        </g>
        <g transform="translate(101 47) rotate(-18)">
          <g class="ldm-step ldm-step-4"><ellipse cx="0" cy="2" rx="4.2" ry="2.8" /><circle cx="-6" cy="1.2" r="1.7" /></g>
        </g>
        <g transform="translate(143 29) rotate(-22)">
          <g class="ldm-step ldm-step-5"><ellipse cx="0" cy="-2" rx="4.2" ry="2.8" /><circle cx="-6" cy="-1.2" r="1.7" /></g>
        </g>
        <g transform="translate(165 25) rotate(12)">
          <g class="ldm-step ldm-step-6"><ellipse cx="0" cy="2" rx="4.2" ry="2.8" /><circle cx="-6" cy="1.2" r="1.7" /></g>
        </g>
        <g transform="translate(188 28) rotate(20)">
          <g class="ldm-step ldm-step-7"><ellipse cx="0" cy="-2" rx="4.2" ry="2.8" /><circle cx="-6" cy="-1.2" r="1.7" /></g>
        </g>

        <circle class="ldm-node-glow ldm-n1" cx="26" cy="48" r="14" />
        <circle class="ldm-node-ring ldm-n1" cx="26" cy="48" r="9" />
        <circle class="ldm-node-core ldm-n1" cx="26" cy="48" r="3.8" />

        <circle class="ldm-node-glow ldm-n2" cx="120" cy="38" r="14" />
        <circle class="ldm-node-ring ldm-n2" cx="120" cy="38" r="9" />
        <circle class="ldm-node-core ldm-n2" cx="120" cy="38" r="3.8" />

        <circle class="ldm-node-glow ldm-n3" cx="214" cy="34" r="14" />
        <circle class="ldm-node-ring ldm-n3" cx="214" cy="34" r="9" />
        <circle class="ldm-node-core ldm-n3" cx="214" cy="34" r="3.8" />
      </svg>

      <p class="ldm-loader-title">
        {{ phase === 'slow' ? '还在等服务回应' : '正在读取你的地图…' }}
      </p>
      <p v-if="phase === 'wake' || phase === 'slow'" class="ldm-loader-hint">
        服务可能刚从休眠中醒来，请稍等，不用刷新页面。
      </p>
      <div v-if="phase === 'slow'" class="state-actions">
        <button class="btn btn-primary" type="button" @click="emit('retry')">重新加载</button>
        <a class="btn" href="/">返回首页</a>
      </div>
    </div>
  </section>
</template>
