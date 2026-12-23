<script setup>
import { ref } from 'vue';

defineProps({
  id: { type: String, required: true },
  name: { type: String, default: 'password' },
  modelValue: { type: String, default: '' },
  autocomplete: { type: String, default: 'current-password' },
  placeholder: { type: String, default: '' },
  invalid: { type: Boolean, default: false },
  describedBy: { type: String, default: '' },
});

const emit = defineEmits(['update:modelValue', 'blur', 'input']);
const visible = ref(false);
const inputRef = ref(null);

function toggle() {
  visible.value = !visible.value;
}

function focus() {
  inputRef.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="input-wrap">
    <input
      :id="id"
      ref="inputRef"
      class="input has-toggle"
      :class="{ 'is-invalid': invalid }"
      :name="name"
      :type="visible ? 'text' : 'password'"
      :value="modelValue"
      :autocomplete="autocomplete"
      :placeholder="placeholder"
      :aria-invalid="invalid ? 'true' : undefined"
      :aria-describedby="describedBy || undefined"
      required
      @input="emit('update:modelValue', $event.target.value); emit('input', $event)"
      @blur="emit('blur', $event)"
    >
    <button
      class="pw-toggle"
      type="button"
      :aria-label="visible ? '隐藏密码' : '显示密码'"
      :aria-pressed="visible ? 'true' : 'false'"
      @click="toggle"
    >
      <svg v-if="!visible" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z" stroke-linejoin="round" />
        <circle cx="10" cy="10" r="2.4" />
      </svg>
      <svg v-else viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M3 3l14 14M8.5 5.2A7.5 7.5 0 0 1 10 5c5 0 8 5 8 5a14.4 14.4 0 0 1-2.5 3.1M11.8 14.7A7.5 7.5 0 0 1 10 15c-5 0-8-5-8-5a14.4 14.4 0 0 1 3.2-3.4" stroke-linecap="round" />
      </svg>
    </button>
  </div>
</template>
