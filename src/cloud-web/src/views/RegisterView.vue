<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import TopBar from '../components/TopBar.vue';
import PasswordInput from '../components/PasswordInput.vue';
import { authApi } from '../api/client.js';
import { DEFAULT_NEXT_PATH, safeNextPath } from '../utils/safeNext.js';
import { validatePassword, validateUsername } from '../utils/validation.js';
import { useCanvasAuth } from '../utils/canvasAuth.js';
import { retireAnonymousCanvasDraft } from '../../../web/canvas-auth.mjs';

const route = useRoute();
const router = useRouter();

const username = ref('');
const password = ref('');
const usernameError = ref('');
const passwordError = ref('');
const formError = ref('');
const submitting = ref(false);

const usernameInputRef = ref(null);
const passwordInputRef = ref(null);

const rawNext = computed(() => {
  const value = route.query.next;
  return typeof value === 'string' ? value : '';
});

const { flow, authLink, backToCanvas, complete } = useCanvasAuth(route, rawNext, submitting);
const loginLink = computed(() => authLink('/login'));

function checkUsername() {
  usernameError.value = validateUsername(username.value, { requiredMessage: '请填写用户名' });
  return !usernameError.value;
}

function checkPassword() {
  passwordError.value = validatePassword(password.value, { requiredMessage: '请设置密码' });
  return !passwordError.value;
}

function onUsernameInput() {
  if (usernameError.value) checkUsername();
  formError.value = '';
}

function onPasswordInput() {
  if (passwordError.value) checkPassword();
  formError.value = '';
}

function navigateAfterRegister(target) {
  if (target === DEFAULT_NEXT_PATH) {
    router.replace('/maps');
    return;
  }
  if (target.startsWith('/cloud/#/')) {
    const hashRoute = target.slice('/cloud/#'.length) || '/maps';
    router.replace(hashRoute);
    return;
  }
  window.location.assign(target);
}

async function onSubmit() {
  if (submitting.value) return;
  const okUser = checkUsername();
  const okPass = checkPassword();
  if (!okUser) {
    usernameInputRef.value?.focus();
    return;
  }
  if (!okPass) {
    passwordInputRef.value?.focus();
    return;
  }

  submitting.value = true;
  formError.value = '';
  try {
    const token = flow.value?.token;
    const user = await authApi.register(username.value.trim(), password.value);
    const target = (token && await complete(user, token)) || safeNextPath(rawNext.value);
    retireAnonymousCanvasDraft();
    navigateAfterRegister(target);
  } catch (err) {
    formError.value = err?.message || '注册失败，请稍后重试。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <TopBar>
    <RouterLink class="btn btn-ghost btn-sm" :to="loginLink" :replace="Boolean(flow)">已有账号？登录</RouterLink>
  </TopBar>

  <main class="auth-main">
    <section class="auth-card" aria-labelledby="register-title">
      <div class="auth-head">
        <h1 id="register-title">创建账号</h1>
        <p>注册后自动登录，你的地图会保存在云端，最多支持 50 张。</p>
      </div>

      <div class="notice notice-note auth-notice">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M10 3.2 2.6 16.2h14.8L10 3.2Z" stroke-linejoin="round" />
          <path d="M10 8.2v3.6M10 14h.01" stroke-linecap="round" />
        </svg>
        <span><strong>暂不支持找回密码，请记好。</strong>可点右侧眼睛图标核对输入后再提交。</span>
      </div>

      <div v-if="formError" class="notice notice-danger auth-notice" role="alert">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M10 6.5v4.5M10 13.8h.01" stroke-linecap="round" />
        </svg>
        <span>{{ formError }}</span>
      </div>

      <form class="auth-form" novalidate @submit.prevent="onSubmit">
        <div class="field">
          <label class="field-label" for="register-username">用户名</label>
          <input
            id="register-username"
            ref="usernameInputRef"
            v-model="username"
            class="input"
            :class="{ 'is-invalid': Boolean(usernameError) }"
            name="username"
            type="text"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            placeholder="例如：林小雨 或 lin_xiaoyu"
            maxlength="20"
            :aria-invalid="usernameError ? 'true' : undefined"
            aria-describedby="register-username-hint register-username-err"
            required
            @blur="checkUsername"
            @input="onUsernameInput"
          >
          <span id="register-username-hint" class="field-hint">3–20 个字符，支持中文、字母、数字、下划线</span>
          <span v-if="usernameError" id="register-username-err" class="field-error">{{ usernameError }}</span>
        </div>

        <div class="field">
          <label class="field-label" for="register-password">设置密码</label>
          <PasswordInput
            id="register-password"
            ref="passwordInputRef"
            v-model="password"
            autocomplete="new-password"
            placeholder="至少 8 个字符"
            :invalid="Boolean(passwordError)"
            described-by="register-password-hint register-password-err"
            @blur="checkPassword"
            @input="onPasswordInput"
          />
          <span id="register-password-hint" class="field-hint">至少 8 个字符</span>
          <span v-if="passwordError" id="register-password-err" class="field-error">{{ passwordError }}</span>
        </div>

        <button class="btn btn-primary btn-block" type="submit" :disabled="submitting">
          <span v-if="submitting" class="spin" aria-hidden="true" />
          <span>{{ submitting ? '正在创建账号…' : '注册并登录' }}</span>
        </button>
      </form>

      <p class="auth-switch">
        已经有账号？<RouterLink :to="loginLink" :replace="Boolean(flow)">去登录</RouterLink>
      </p>
      <button v-if="flow" class="btn btn-ghost btn-block" type="button" :disabled="submitting" @click="backToCanvas">返回画布</button>
    </section>
  </main>
</template>
