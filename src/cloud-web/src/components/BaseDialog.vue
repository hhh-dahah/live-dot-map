<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = defineProps({
  open: { type: Boolean, default: false },
  titleId: { type: String, required: true },
  title: { type: String, required: true },
});

const emit = defineEmits(['close']);
const cardRef = ref(null);
let lastTrigger = null;

function onKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    event.preventDefault();
    emit('close');
  }
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      lastTrigger = document.activeElement;
      document.body.style.overflow = 'hidden';
      document.addEventListener('keydown', onKeydown);
      await nextTick();
      const target = cardRef.value?.querySelector('input, .btn-primary, .btn-danger, .btn');
      target?.focus();
    } else {
      document.body.style.overflow = '';
      document.removeEventListener('keydown', onKeydown);
      if (lastTrigger && typeof lastTrigger.focus === 'function') {
        lastTrigger.focus();
        lastTrigger = null;
      }
    }
  },
);

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  document.body.style.overflow = '';
});
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog-ov"
      :class="{ 'is-open': open }"
      :aria-hidden="open ? 'false' : 'true'"
      @click.self="emit('close')"
    >
      <div
        v-if="open"
        ref="cardRef"
        class="dialog-card"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
      >
        <h2 :id="titleId" class="dialog-title">{{ title }}</h2>
        <slot />
      </div>
    </div>
  </Teleport>
</template>
