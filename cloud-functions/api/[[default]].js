// EdgeOne Makers Node Cloud Function: catch-all proxy for /api/* -> Vercel Spring Boot
// Official docs: https://makers.edgeone.link/document/node-functions

const ALLOWED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "cookie",
  "x-ldm-request",
];

const PASSTHROUGH_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "vary",
  "location",
  "etag",
  "retry-after",
];

const UPSTREAM_TIMEOUT_MS = 60_000;

function unavailableResponse(reasonCode) {
  return new Response(
    JSON.stringify({
      error: {
        code: "BACKEND_UNAVAILABLE",
        message: "云端服务暂时不可用，请稍后重试",
      },
      spikeReason: reasonCode,
    }),
    {
      status: 502,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}

function readEnv(context, name) {
  const ctxVal = context?.env?.[name];
  if (typeof ctxVal === "string" && ctxVal.length > 0) return ctxVal;
  if (typeof process !== "undefined" && typeof process.env?.[name] === "string") {
    return process.env[name];
  }
  return "";
}

function resolveClientIp(context, request) {
  if (typeof context?.clientIp === "string" && context.clientIp.trim()) {
    return context.clientIp.trim();
  }
  const eoIp = request.headers.get("eo-connecting-ip");
  if (eoIp && eoIp.trim()) {
    return eoIp.trim();
  }
  return "";
}

export async function onRequest(context) {
  const request = context.request;
  const backendUrl = readEnv(context, "LDM_BACKEND_URL").trim().replace(/\/+$/, "");
  const proxySecret = readEnv(context, "LDM_PROXY_SECRET").trim();

  if (!backendUrl || !proxySecret) {
    return unavailableResponse("CONFIG_MISSING");
  }

  let incomingUrl;
  try {
    incomingUrl = new URL(request.url);
  } catch {
    return unavailableResponse("INVALID_REQUEST_URL");
  }

  if (!incomingUrl.pathname.startsWith("/api/") && incomingUrl.pathname !== "/api") {
    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: "接口不存在" } }),
      {
        status: 404,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      },
    );
  }

  const targetUrl = `${backendUrl}${incomingUrl.pathname}${incomingUrl.search}`;

  const upstreamHeaders = new Headers();
  for (const name of ALLOWED_REQUEST_HEADERS) {
    const val = request.headers.get(name);
    if (val !== null) {
      upstreamHeaders.set(name, val);
    }
  }
  // Always override trust headers; any client-supplied x-ldm-* other than x-ldm-request is dropped above.
  upstreamHeaders.set("x-ldm-proxy-secret", proxySecret);
  const clientIp = resolveClientIp(context, request);
  if (clientIp) {
    upstreamHeaders.set("x-ldm-client-ip", clientIp);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  let body;
  if (hasBody) {
    try {
      const buf = await request.arrayBuffer();
      if (buf.byteLength > 0) {
        body = buf;
      }
    } catch {
      return unavailableResponse("REQUEST_BODY_READ_FAILED");
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  let upstreamRes;
  try {
    upstreamRes = await fetch(targetUrl, {
      method,
      headers: upstreamHeaders,
      body,
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (err) {
    const code = err?.name === "AbortError" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_CONNECT_FAILED";
    return unavailableResponse(code);
  } finally {
    clearTimeout(timer);
  }

  const resHeaders = new Headers();
  for (const name of PASSTHROUGH_RESPONSE_HEADERS) {
    const val = upstreamRes.headers.get(name);
    if (val !== null) {
      resHeaders.set(name, val);
    }
  }
  if (!resHeaders.has("cache-control")) {
    resHeaders.set("cache-control", "no-store");
  }

  // Preserve multiple Set-Cookie headers distinctly (Node 20+ undici getSetCookie).
  let upstreamSetCookieCount = -1;
  if (typeof upstreamRes.headers.getSetCookie === "function") {
    const cookies = upstreamRes.headers.getSetCookie();
    upstreamSetCookieCount = cookies.length;
    for (const sc of cookies) {
      resHeaders.append("set-cookie", sc);
    }
  } else {
    const sc = upstreamRes.headers.get("set-cookie");
    if (sc) {
      upstreamSetCookieCount = 1;
      resHeaders.append("set-cookie", sc);
    }
  }

  const resSetCookieCount =
    typeof resHeaders.getSetCookie === "function" ? resHeaders.getSetCookie().length : -1;

  // Non-sensitive spike diagnostic headers
  const region = context?.server?.region;
  if (typeof region === "string" && region) {
    resHeaders.set("x-spike-eo-region", region);
  }
  resHeaders.set("x-spike-node-version", process.version);
  resHeaders.set("x-spike-upstream-sc-count", String(upstreamSetCookieCount));
  resHeaders.set("x-spike-res-sc-count", String(resSetCookieCount));

  const status = upstreamRes.status;
  if (status === 204 || status === 304) {
    return new Response(null, { status, headers: resHeaders });
  }

  const resBody = await upstreamRes.arrayBuffer();
  return new Response(resBody, { status, headers: resHeaders });
}

export default onRequest;
