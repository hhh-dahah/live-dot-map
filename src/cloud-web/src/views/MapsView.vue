<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import TopBar from '../components/TopBar.vue';
import LdmLoader from '../components/LdmLoader.vue';
import BaseDialog from '../components/BaseDialog.vue';
import ToastBar from '../components/ToastBar.vue';
import { authApi, mapsApi } from '../api/client.js';
import { createInitialMapDocument, DEFAULT_MAP_TITLE } from '../utils/blankMap.js';
import { parseImportedMapText } from '../utils/importMap.js';
import { formatUpdatedTime } from '../utils/formatTime.js';
import { validateMapTitle } from '../utils/validation.js';
import {
  countCloudUnsaved,
  discardCloudSession,
  listCloudDrafts,
  removeCloudDraft,
} from '../../../web/cloud-draft.mjs';
import { createDraftStore, readUnuploadedLocalDraft } from '../../../web/sync.mjs';
import { retireAnonymousCanvasDraft, takeCanvasAuthError } from '../../../web/canvas-auth.mjs';

const MAX_MAPS = 50;

const router = useRouter();
const route = useRoute();

const user = ref(null);
const maps = ref([]);
const status = ref('loading'); // loading | ready | error
const loadErrorMessage = ref('');
const actionError = ref('');
const searchQuery = ref('');
const draftMapIds = ref(new Set());

// 来自 U1e 的未登录画布本地草稿
const localDraft = ref(null);
const localDraftDismissed = ref(false);
const savingLocalDraft = ref(false);

// 操作状态
const creating = ref(false);
const importing = ref(false);
const fileInputRef = ref(null);
const searchInputRef = ref(null);

// 改名弹窗
const renameOpen = ref(false);
const renameTarget = ref(null);
const renameValue = ref('');
const renameError = ref('');
const renameSubmitting = ref(false);

// 删除弹窗
const deleteOpen = ref(false);
const deleteTarget = ref(null);
const deleteSubmitting = ref(false);

// 退出登录弹窗
const logoutOpen = ref(false);
const logoutDraftCount = ref(0);
const logoutSubmitting = ref(false);

// 轻提示
const toastMessage = ref('');
const toastOpen = ref(false);
let toastTimer = 0;

function showToast(message) {
  toastMessage.value = message;
  toastOpen.value = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastOpen.value = false;
  }, 2400);
}

function mapHref(id) {
  return `/app.html?cloud=${encodeURIComponent(String(id))}`;
}

function refreshCloudDraftFlags() {
  if (!user.value?.id) {
    draftMapIds.value = new Set();
    return;
  }
  const items = listCloudDrafts(user.value.id);
  draftMapIds.value = new Set(items.map((item) => item.mapId).filter(Boolean));
}

function refreshLocalUnuploadedDraft() {
  try {
    const info = readUnuploadedLocalDraft();
    localDraft.value = info?.hasDraft ? info : null;
  } catch {
    localDraft.value = null;
  }
}

const showLocalDraftBanner = computed(
  () => status.value === 'ready' && Boolean(localDraft.value?.hasDraft) && !localDraftDismissed.value,
);

const showSearch = computed(() => maps.value.length > 4 || searchQuery.value.trim().length > 0);

const filteredMaps = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  if (!kw) return maps.value;
  return maps.value.filter((item) => String(item.title || '').toLowerCase().includes(kw));
});

function sortMapsByUpdatedDesc(list) {
  return [...list].sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
}

function handleUnauthorized() {
  router.replace(route.query.new === '1'
    ? { path: '/login', query: { next: '/cloud/#/maps?new=1' } }
    : { path: '/login' });
}

async function loadPage() {
  status.value = 'loading';
  loadErrorMessage.value = '';
  actionError.value = '';
  try {
    const me = await authApi.me();
    user.value = me;
    actionError.value = takeCanvasAuthError(me?.id);
    if (me?.id) retireAnonymousCanvasDraft();
    const data = await mapsApi.list();
    maps.value = sortMapsByUpdatedDesc(Array.isArray(data?.maps) ? data.maps : []);
    refreshCloudDraftFlags();
    refreshLocalUnuploadedDraft();
    status.value = 'ready';
    if (route.query.new === '1') {
      let requestedAt = 0;
      try {
        requestedAt = Number(sessionStorage.getItem('dotmap-tour-create'));
        sessionStorage.removeItem('dotmap-tour-create');
      } catch { /* 默认显示地图列表，由用户手动新建 */ }
      const query = { ...route.query };
      delete query.new;
      await router.replace({ path: route.path, query });
      const age = Date.now() - requestedAt;
      if (age >= 0 && age < 30 * 60 * 1000) await onCreateMap();
    }
  } catch (err) {
    if (err?.status === 401) {
      handleUnauthorized();
      return;
    }
    loadErrorMessage.value = err?.message || '可能是网络波动，或服务正在启动中。你保存在本机的内容不会丢失，稍后再试一次。';
    status.value = 'error';
  }
}

async function onCreateMap() {
  if (creating.value) return;
  creating.value = true;
  actionError.value = '';
  try {
    const doc = createInitialMapDocument(DEFAULT_MAP_TITLE);
    const created = await mapsApi.create(DEFAULT_MAP_TITLE, doc, user.value.id);
    if (!created?.id) {
      throw new Error('创建成功但未返回地图编号，请刷新重试。');
    }
    window.location.assign(mapHref(created.id));
  } catch (err) {
    if (err?.status === 401) {
      handleUnauthorized();
      return;
    }
    actionError.value = err?.message || '新建地图失败，请稍后重试。';
    creating.value = false;
  }
}

function triggerImport() {
  if (importing.value) return;
  actionError.value = '';
  if (fileInputRef.value) {
    fileInputRef.value.value = '';
    fileInputRef.value.click();
  }
}

async function onImportFileChange(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  if (importing.value) return;
  importing.value = true;
  actionError.value = '';
  const expectedUserId = user.value.id;
  try {
    const text = await file.text();
    const { title, document } = parseImportedMapText(text, file.name);
    const created = await mapsApi.create(title, document, expectedUserId);
    if (!created?.id) {
      throw new Error('导入成功但未返回地图编号，请刷新查看。');
    }
    maps.value = sortMapsByUpdatedDesc([created, ...maps.value]);
    showToast(`已导入「${created.title || title}」`);
  } catch (err) {
    if (err?.status === 401) {
      handleUnauthorized();
      return;
    }
    actionError.value = err?.message || '导入失败，请确认文件是有效的活点地图 JSON。';
  } finally {
    importing.value = false;
    if (fileInputRef.value) fileInputRef.value.value = '';
  }
}

async function onSaveLocalDraftToCloud() {
  if (savingLocalDraft.value) return;
  const draft = localDraft.value;
  if (!draft?.hasDraft || !draft.document) return;

  savingLocalDraft.value = true;
  actionError.value = '';
  try {
    const title = String(draft.name || draft.document.name || DEFAULT_MAP_TITLE).trim().slice(0, 80) || DEFAULT_MAP_TITLE;
    const payloadDoc = JSON.parse(JSON.stringify(draft.document));
    payloadDoc.name = title;

    const created = await mapsApi.create(title, payloadDoc, user.value.id);
    if (!created?.id) {
      throw new Error('保存成功但未返回地图编号，本地内容已保留。');
    }

    // 仅在上传成功且本地草稿未被其他标签页改写时才清除本地草稿
    const latest = readUnuploadedLocalDraft();
    if (latest?.hasDraft && latest.hash === draft.hash) {
      createDraftStore({ namespace: 'live-dot-map', key: 'map' }).clear();
    }
    localDraft.value = null;
    refreshLocalUnuploadedDraft();
    maps.value = sortMapsByUpdatedDesc([created, ...maps.value]);
    showToast('已保存到云端');
  } catch (err) {
    if (err?.status === 401) {
      handleUnauthorized();
      return;
    }
    actionError.value = err?.message || '保存到云端失败，本地内容已为你保留，可稍后再试。';
  } finally {
    savingLocalDraft.value = false;
  }
}

function onDismissLocalDraft() {
  localDraftDismissed.value = true;
}

function openRenameDialog(item) {
  renameTarget.value = item;
  renameValue.value = item.title || '';
  renameError.value = '';
  renameOpen.value = true;
}

function closeRenameDialog() {
  if (renameSubmitting.value) return;
  renameOpen.value = false;
}

async function submitRename() {
  if (renameSubmitting.value || !renameTarget.value) return;
  const msg = validateMapTitle(renameValue.value);
  if (msg) {
    renameError.value = msg;
    return;
  }
  const nextTitle = renameValue.value.trim();
  renameSubmitting.value = true;
  renameError.value = '';
  try {
    const updated = await mapsApi.rename(renameTarget.value.id, nextTitle);
    maps.value = maps.value.map((item) => (
      item.id === renameTarget.value.id
        ? {
            ...item,
            title: updated?.title || nextTitle,
            updatedAt: updated?.updatedAt || item.updatedAt,
          }
        : item
    ));
    renameOpen.value = false;
    showToast('已更新名称');
  } catch (err) {
    if (err?.status === 401) {
      renameOpen.value = false;
      handleUnauthorized();
      return;
    }
    renameError.value = err?.message || '改名失败，请稍后重试。';
  } finally {
    renameSubmitting.value = false;
  }
}

function openDeleteDialog(item) {
  deleteTarget.value = item;
  deleteOpen.value = true;
}

function closeDeleteDialog() {
  if (deleteSubmitting.value) return;
  deleteOpen.value = false;
}

async function confirmDelete() {
  if (deleteSubmitting.value || !deleteTarget.value) return;
  const target = deleteTarget.value;
  deleteSubmitting.value = true;
  actionError.value = '';
  try {
    await mapsApi.remove(target.id);
    if (user.value?.id) {
      removeCloudDraft(user.value.id, target.id);
    }
    maps.value = maps.value.filter((item) => item.id !== target.id);
    refreshCloudDraftFlags();
    deleteOpen.value = false;
    showToast('已删除地图');
  } catch (err) {
    if (err?.status === 401) {
      deleteOpen.value = false;
      handleUnauthorized();
      return;
    }
    deleteOpen.value = false;
    actionError.value = err?.message || '删除失败，请稍后重试。';
  } finally {
    deleteSubmitting.value = false;
  }
}

function onLogoutClick() {
  const count = user.value?.id ? countCloudUnsaved(user.value.id) : 0;
  if (count > 0) {
    logoutDraftCount.value = count;
    logoutOpen.value = true;
    return;
  }
  void performLogout();
}

function closeLogoutDialog() {
  if (logoutSubmitting.value) return;
  logoutOpen.value = false;
}

async function performLogout() {
  if (logoutSubmitting.value) return;
  const userId = user.value?.id;
  logoutSubmitting.value = true;
  actionError.value = '';
  try {
    await authApi.logout();
  } catch (err) {
    if (err?.status !== 401) {
      logoutSubmitting.value = false;
      logoutOpen.value = false;
      actionError.value = err?.message || '退出登录失败，请检查网络后再试。';
      return;
    }
  }
  if (userId) {
    discardCloudSession(userId);
  }
  retireAnonymousCanvasDraft();
  logoutSubmitting.value = false;
  logoutOpen.value = false;
  router.replace({ path: '/login' });
}

function clearSearch() {
  searchQuery.value = '';
  searchInputRef.value?.focus();
}

onMounted(() => {
  void loadPage();
});

onBeforeUnmount(() => {
  clearTimeout(toastTimer);
});
</script>

<template>
  <TopBar :username="user?.username || ''">
    <button
      v-if="user"
      class="btn btn-ghost btn-sm"
      type="button"
      :disabled="logoutSubmitting"
      @click="onLogoutClick"
    >
      退出
    </button>
  </TopBar>

  <main class="maps-main">
    <input
      ref="fileInputRef"
      class="sr-only"
      type="file"
      accept=".json,application/json"
      aria-label="选择本地地图 JSON 文件"
      @change="onImportFileChange"
    >

    <div class="maps-head">
      <div class="maps-title-group">
        <h1>我的地图</h1>
        <span v-if="status === 'ready'" class="count-pill tabular">{{ maps.length }} / {{ MAX_MAPS }}</span>
      </div>
      <div v-if="status === 'ready' && maps.length > 0" class="maps-actions">
        <button class="btn" type="button" :disabled="importing" @click="triggerImport">
          <span v-if="importing" class="spin spin-dark" aria-hidden="true" />
          <svg v-else viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M9 3v8.5M5.5 8 9 11.5 12.5 8M3.5 14.5h11" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ importing ? '导入中…' : '导入 JSON' }}</span>
        </button>
        <button class="btn btn-primary" type="button" :disabled="creating" @click="onCreateMap">
          <span v-if="creating" class="spin" aria-hidden="true" />
          <svg v-else viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M9 3.5v11M3.5 9h11" stroke-linecap="round" />
          </svg>
          <span>{{ creating ? '创建中…' : '新建地图' }}</span>
        </button>
      </div>
    </div>

    <div v-if="actionError" class="notice notice-danger maps-inline-error" role="alert">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6.5v4.5M10 13.8h.01" stroke-linecap="round" />
      </svg>
      <span>{{ actionError }}</span>
    </div>

    <!-- 未登录画布本地草稿提示条（来自 U1e readUnuploadedLocalDraft） -->
    <section
      v-if="showLocalDraftBanner"
      class="local-draft-banner"
      aria-label="未保存到云端的本地地图"
    >
      <div class="local-draft-copy">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path d="M10 3.2 2.6 16.2h14.8L10 3.2Z" stroke-linejoin="round" />
          <path d="M10 8.2v3.6M10 14h.01" stroke-linecap="round" />
        </svg>
        <div class="local-draft-text">
          <span class="local-draft-title">这个浏览器里还有一张没保存到云端的地图</span>
          <span v-if="localDraft?.name" class="local-draft-sub">「{{ localDraft.name }}」</span>
        </div>
      </div>
      <div class="local-draft-actions">
        <button class="btn" type="button" :disabled="savingLocalDraft" @click="onDismissLocalDraft">
          暂不处理
        </button>
        <button class="btn btn-primary" type="button" :disabled="savingLocalDraft" @click="onSaveLocalDraftToCloud">
          <span v-if="savingLocalDraft" class="spin" aria-hidden="true" />
          <span>{{ savingLocalDraft ? '保存中…' : '保存到云端' }}</span>
        </button>
      </div>
    </section>

    <!-- 加载中 -->
    <LdmLoader v-if="status === 'loading'" @retry="loadPage" />

    <!-- 加载失败 -->
    <section v-else-if="status === 'error'" class="state-card" role="alert">
      <svg width="56" height="56" viewBox="0 0 56 56" fill="none" aria-hidden="true" style="display: block; margin: 0 auto;">
        <circle cx="28" cy="28" r="24" fill="#fdf0ee" stroke="#f1c4be" stroke-width="1.5" />
        <path d="M16 33 C 22 25, 28 31, 32 27" stroke="#c93b2b" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="4 4" />
        <circle cx="16" cy="33" r="3.5" fill="#c93b2b" />
        <circle cx="40" cy="23" r="4.5" fill="#ffffff" stroke="#c93b2b" stroke-width="2" />
        <path d="M35 28l-2 2" stroke="#c93b2b" stroke-width="2" stroke-linecap="round" />
      </svg>

      <h2>暂时连不上云端服务</h2>
      <p>{{ loadErrorMessage }}</p>

      <div class="state-actions">
        <button class="btn btn-primary" type="button" @click="loadPage">重新加载</button>
        <a class="btn" href="/">返回首页</a>
      </div>
    </section>

    <!-- 空列表 -->
    <section v-else-if="maps.length === 0" class="state-card" aria-labelledby="empty-title">
      <svg width="160" height="72" viewBox="0 0 160 72" fill="none" aria-hidden="true" style="display: block; margin: 0 auto;">
        <path d="M24 46 C 54 16, 102 58, 136 26" stroke="var(--line-strong)" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="5 6" />
        <circle cx="24" cy="46" r="10" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2.5" />
        <circle cx="24" cy="46" r="3.5" fill="var(--accent)" />
        <circle cx="80" cy="36" r="7" fill="var(--card)" stroke="var(--line-strong)" stroke-width="2.2" />
        <circle cx="136" cy="26" r="10" fill="var(--card)" stroke="var(--line-strong)" stroke-width="2.2" stroke-dasharray="4 3" />
        <path d="M136 22.5v7M132.5 26h7" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" />
      </svg>

      <h2 id="empty-title">还没有云端地图</h2>
      <p>新建一张空白地图，或导入电脑上的 <span class="mono">map.json</span>，<br>手机和电脑就能接着编辑。</p>

      <div class="state-actions">
        <a class="btn" href="/app.html?tour=1&amp;next=%2Fcloud%2F%23%2Fmaps">先跟着做一遍</a>
        <button class="btn btn-primary" type="button" :disabled="creating" @click="onCreateMap">
          <span v-if="creating" class="spin" aria-hidden="true" />
          <svg v-else viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M9 3.5v11M3.5 9h11" stroke-linecap="round" />
          </svg>
          <span>{{ creating ? '创建中…' : '新建第一张地图' }}</span>
        </button>
        <button class="btn" type="button" :disabled="importing" @click="triggerImport">
          <span v-if="importing" class="spin spin-dark" aria-hidden="true" />
          <svg v-else viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M9 3v8.5M5.5 8 9 11.5 12.5 8M3.5 14.5h11" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ importing ? '导入中…' : '导入本地 JSON' }}</span>
        </button>
      </div>
    </section>

    <!-- 地图列表 -->
    <template v-else>
      <div v-if="showSearch" class="maps-toolbar">
        <div class="search-box">
          <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <circle cx="8" cy="8" r="5" />
            <path d="m12 12 3.5 3.5" stroke-linecap="round" />
          </svg>
          <label class="sr-only" for="map-search">搜索地图标题</label>
          <input
            id="map-search"
            ref="searchInputRef"
            v-model="searchQuery"
            class="input"
            type="search"
            placeholder="搜索地图名称…"
            autocomplete="off"
          >
        </div>
      </div>

      <section v-if="filteredMaps.length > 0" class="maps-grid" aria-label="云端地图列表">
        <article v-for="item in filteredMaps" :key="item.id" class="map-card">
          <a class="map-card-link" :href="mapHref(item.id)">
            <div class="map-card-top">
              <h2 class="map-card-title">{{ item.title }}</h2>
              <span class="map-mini-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="6" cy="17" r="2.5" />
                  <circle cx="18" cy="7" r="2.5" />
                  <path d="M8.2 15.2 15.8 8.8" stroke-linecap="round" />
                </svg>
              </span>
            </div>
            <div class="map-card-meta">
              <span class="tabular">{{ formatUpdatedTime(item.updatedAt) }}</span>
            </div>
            <div v-if="draftMapIds.has(String(item.id))">
              <span class="draft-badge">本机有未同步修改</span>
            </div>
          </a>
          <div class="map-card-foot">
            <a class="btn btn-ghost btn-open" :href="mapHref(item.id)">打开地图</a>
            <button class="btn btn-ghost" type="button" @click="openRenameDialog(item)">改名</button>
            <button class="btn btn-danger-ghost" type="button" @click="openDeleteDialog(item)">删除</button>
          </div>
        </article>
      </section>

      <div v-else class="state-card">
        <h2>没找到匹配的地图</h2>
        <p>换个关键词试试，或清空搜索查看全部地图。</p>
        <div class="state-actions">
          <button class="btn" type="button" @click="clearSearch">清空搜索</button>
        </div>
      </div>
    </template>
  </main>

  <!-- 改名弹窗 -->
  <BaseDialog :open="renameOpen" title-id="rename-dialog-title" title="重命名地图" @close="closeRenameDialog">
    <form style="margin-top: 14px;" novalidate @submit.prevent="submitRename">
      <div class="field">
        <label class="field-label" for="rename-input">新名称</label>
        <input
          id="rename-input"
          v-model="renameValue"
          class="input"
          :class="{ 'is-invalid': Boolean(renameError) }"
          type="text"
          maxlength="80"
          placeholder="1–80 个字符"
          required
          @input="renameError = ''"
        >
        <span v-if="renameError" class="field-error">{{ renameError }}</span>
      </div>
      <div class="dialog-actions">
        <button class="btn" type="button" :disabled="renameSubmitting" @click="closeRenameDialog">取消</button>
        <button class="btn btn-primary" type="submit" :disabled="renameSubmitting">
          <span v-if="renameSubmitting" class="spin" aria-hidden="true" />
          <span>{{ renameSubmitting ? '保存中…' : '保存名称' }}</span>
        </button>
      </div>
    </form>
  </BaseDialog>

  <!-- 删除确认弹窗 -->
  <BaseDialog :open="deleteOpen" title-id="delete-dialog-title" title="删除这张地图？" @close="closeDeleteDialog">
    <p class="dialog-body">
      即将删除 <strong>“{{ deleteTarget?.title }}”</strong>。删除后无法恢复，如有需要请先打开画布导出备份。
    </p>
    <div class="dialog-actions">
      <button class="btn" type="button" :disabled="deleteSubmitting" @click="closeDeleteDialog">取消</button>
      <button class="btn btn-danger" type="button" :disabled="deleteSubmitting" @click="confirmDelete">
        <span v-if="deleteSubmitting" class="spin" aria-hidden="true" />
        <span>{{ deleteSubmitting ? '删除中…' : '确认删除' }}</span>
      </button>
    </div>
  </BaseDialog>

  <!-- 退出登录弹窗 -->
  <BaseDialog :open="logoutOpen" title-id="logout-dialog-title" title="有未保存的内容，确定退出吗？" @close="closeLogoutDialog">
    <p class="dialog-body">
      当前浏览器里还有 <strong>{{ logoutDraftCount }} 张地图</strong> 的未同步修改。退出会清除这些本机暂存，建议先打开地图确认已保存。
    </p>
    <div class="dialog-actions">
      <button class="btn" type="button" :disabled="logoutSubmitting" @click="closeLogoutDialog">先不退出</button>
      <button class="btn btn-danger" type="button" :disabled="logoutSubmitting" @click="performLogout">
        <span v-if="logoutSubmitting" class="spin" aria-hidden="true" />
        <span>{{ logoutSubmitting ? '退出中…' : '清除暂存并退出' }}</span>
      </button>
    </div>
  </BaseDialog>

  <ToastBar :open="toastOpen" :message="toastMessage" />
</template>
