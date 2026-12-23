<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import TopBar from '../components/TopBar.vue';
import PasswordInput from '../components/PasswordInput.vue';
import { authApi } from '../api/client.js';
import { DEFAULT_NEXT_PATH, isSafeCustomNext, safeNextPath } from '../utils/safeNext.js';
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

const hasCustomNext = computed(() => isSafeCustomNext(rawNext.value));
const { flow, authLink, backToCanvas, complete } = useCanvasAuth(route, rawNext, submitting);
const registerLink = computed(() => authLink('/register'));

function checkUsername() {
  usernameError.value = validateUsername(username.value, { requiredMessage: '请输入用户名' });
  return !usernameError.value;
}

function checkPassword() {
  passwordError.value = validatePassword(password.value, { requiredMessage: '请输入密码' });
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

function navigateAfterLogin(target) {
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
    const user = await authApi.login(username.value.trim(), password.value);
    const target = (token && await complete(user, token)) || safeNextPath(rawNext.value);
    retireAnonymousCanvasDraft();
    navigateAfterLogin(target);
  } catch (err) {
    formError.value = err?.message || '登录失败，请稍后重试。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <TopBar>
    <RouterLink class="btn btn-ghost btn-sm" :to="registerLink" :replace="Boolean(flow)">注册账号</RouterLink>
  </TopBar>

  <main class="auth-main">
    <section class="auth-card" aria-labelledby="login-title">
      <div class="auth-head">
        <h1 id="login-title">登录云端地图</h1>
        <p>登录后，电脑和手机打开的是同一份地图，改动自动保存。</p>
      </div>

      <div v-if="hasCustomNext" class="notice notice-info auth-notice">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M10 9v4.5M10 6.5h.01" stroke-linecap="round" />
        </svg>
        <span>{{ safeNextPath(rawNext) === '/cloud/#/maps?new=1' ? '登录后会新建一张地图。' : '登录后会继续打开刚才那张地图。' }}</span>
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
          <label class="field-label" for="login-username">用户名</label>
          <input
            id="login-username"
            ref="usernameInputRef"
            v-model="username"
            class="input"
            :class="{ 'is-invalid': Boolean(usernameError) }"
            name="username"
            type="text"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            placeholder="例如：lin_xiaoyu"
            maxlength="20"
            :aria-invalid="usernameError ? 'true' : undefined"
            aria-describedby="login-username-err"
            required
            @blur="checkUsername"
            @input="onUsernameInput"
          >
          <span v-if="usernameError" id="login-username-err" class="field-error">{{ usernameError }}</span>
        </div>

        <div class="field">
          <label class="field-label" for="login-password">密码</label>
          <PasswordInput
            id="login-password"
            ref="passwordInputRef"
            v-model="password"
            autocomplete="current-password"
            placeholder="请输入至少 8 位密码"
            :invalid="Boolean(passwordError)"
            described-by="login-password-err"
            @blur="checkPassword"
            @input="onPasswordInput"
          />
          <span v-if="passwordError" id="login-password-err" class="field-error">{{ passwordError }}</span>
        </div>

        <button class="btn btn-primary btn-block" type="submit" :disabled="submitting">
          <span v-if="submitting" class="spin" aria-hidden="true" />
          <span>{{ submitting ? '正在登录…' : '登录' }}</span>
        </button>
      </form>

      <p class="auth-switch">
        还没有账号？<RouterLink :to="registerLink" :replace="Boolean(flow)">去注册</RouterLink>
      </p>
      <button v-if="flow" class="btn btn-ghost btn-block" type="button" :disabled="submitting" @click="backToCanvas">返回画布</button>
    </section>
  </main>
</template>
