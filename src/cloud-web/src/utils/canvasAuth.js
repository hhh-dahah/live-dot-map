import { computed } from 'vue';
import { mapsApi } from '../api/client.js';
import { cancelCanvasAuth, completeCanvasAuth, readCanvasAuth } from '../../../web/canvas-auth.mjs';
import { isSafeCustomNext, safeNextPath } from './safeNext.js';

export function useCanvasAuth(route, rawNext, submitting) {
  const flow = computed(() => readCanvasAuth(route.query.canvas));

  function authLink(path) {
    const query = {};
    if (isSafeCustomNext(rawNext.value)) query.next = safeNextPath(rawNext.value);
    if (flow.value) query.canvas = flow.value.token;
    return { path, query };
  }

  function backToCanvas() {
    if (submitting.value) return;
    cancelCanvasAuth(flow.value?.token);
    if (window.history.length > 1) window.history.back();
    else window.location.replace('/app.html');
  }

  function complete(user, token) {
    return user?.id ? completeCanvasAuth(token, mapsApi.create, user.id) : null;
  }

  return { flow, authLink, backToCanvas, complete };
}
