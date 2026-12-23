<script setup>
defineProps({
  message: { type: String, default: '' },
  open: { type: Boolean, default: false },
});
</script>

<template>
  <div class="toast" :class="{ 'is-open': open }" role="status" aria-live="polite">
    {{ message }}
  </div>
</template>
