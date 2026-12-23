package top.livedotmap.spike;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class SpikeController {

    private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
    private static final Instant STARTED_AT = Instant.now();
    private static final long STARTED_NANOS = System.nanoTime();
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final byte[] expectedSecretBytes;
    private final boolean secretConfigured;

    public SpikeController() {
        String envSecret = System.getenv("LDM_PROXY_SECRET");
        if (envSecret != null && !envSecret.isBlank()) {
            this.expectedSecretBytes = envSecret.getBytes(StandardCharsets.UTF_8);
            this.secretConfigured = true;
        } else {
            this.expectedSecretBytes = new byte[0];
            this.secretConfigured = false;
        }
    }

    @RequestMapping("/health")
    public void health(
            HttpServletRequest request,
            HttpServletResponse response,
            @RequestParam(value = "strict", required = false) String strict
    ) throws IOException {
        boolean secretValid = isProxySecretValid(request);
        List<String> xLdmHeaders = collectHeaderNames(request, true);
        String clientIp = secretValid ? request.getHeader("X-LDM-Client-IP") : null;

        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentType("application/json; charset=utf-8");

        if ("1".equals(strict) && !secretValid) {
            response.setStatus(403);
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("error", Map.of("code", "FORBIDDEN", "message", "代理密钥无效或缺失"));
            err.put("secretConfigured", secretConfigured);
            err.put("proxySecretValid", false);
            err.put("xLdmHeaderNames", xLdmHeaders);
            MAPPER.writeValue(response.getOutputStream(), err);
            return;
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", "ok");
        body.put("secretConfigured", secretConfigured);
        body.put("proxySecretValid", secretValid);
        body.put("clientIp", clientIp);
        body.put("xLdmHeaderNames", xLdmHeaders);
        body.put("startedAt", STARTED_AT.toString());
        body.put("uptimeMs", (System.nanoTime() - STARTED_NANOS) / 1_000_000L);
        response.setStatus(200);
        MAPPER.writeValue(response.getOutputStream(), body);
    }

    @RequestMapping("/echo")
    public void echo(
            HttpServletRequest request,
            HttpServletResponse response,
            @RequestParam(value = "status", required = false) Integer forcedStatus,
            @RequestParam(value = "responseBytes", required = false) Integer responseBytes
    ) throws IOException {
        boolean secretValid = isProxySecretValid(request);
        long bodyBytes = countBodyBytes(request.getInputStream());
        List<String> xLdmHeaders = collectHeaderNames(request, true);
        List<String> allHeaders = collectHeaderNames(request, false);
        String clientIpHeader = request.getHeader("X-LDM-Client-IP");

        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentType("application/json; charset=utf-8");

        // Always emit two distinct Set-Cookie headers for proxy verification
        ResponseCookie cookieA = ResponseCookie.from("ldm_spike_a", "alpha-1")
                .path("/")
                .httpOnly(true)
                .sameSite("Lax")
                .secure(true)
                .build();
        ResponseCookie cookieB = ResponseCookie.from("ldm_spike_b", "beta-2")
                .path("/")
                .httpOnly(true)
                .sameSite("Lax")
                .secure(true)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookieA.toString());
        response.addHeader(HttpHeaders.SET_COOKIE, cookieB.toString());

        if (forcedStatus != null && forcedStatus >= 400 && forcedStatus <= 599) {
            response.setStatus(forcedStatus);
            Map<String, Object> err = new LinkedHashMap<>();
            err.put("error", Map.of(
                    "code", forcedStatus == 404 ? "NOT_FOUND" : (forcedStatus == 409 ? "VERSION_CONFLICT" : "SPIKE_ERROR"),
                    "message", "模拟状态码 " + forcedStatus
            ));
            err.put("method", request.getMethod());
            err.put("bodyBytes", bodyBytes);
            err.put("secretConfigured", secretConfigured);
            err.put("proxySecretValid", secretValid);
            err.put("clientIp", secretValid ? clientIpHeader : null);
            err.put("xLdmHeaderNames", xLdmHeaders);
            MAPPER.writeValue(response.getOutputStream(), err);
            return;
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("method", request.getMethod());
        payload.put("path", request.getRequestURI());
        payload.put("query", request.getQueryString());
        payload.put("contentType", request.getContentType());
        payload.put("bodyBytes", bodyBytes);
        payload.put("secretConfigured", secretConfigured);
        payload.put("proxySecretValid", secretValid);
        payload.put("clientIp", secretValid ? clientIpHeader : null);
        payload.put("xLdmHeaderNames", xLdmHeaders);
        payload.put("headerNames", allHeaders);
        payload.put("cookieHeaderPresent", request.getHeader("Cookie") != null);
        payload.put("startedAt", STARTED_AT.toString());
        payload.put("uptimeMs", (System.nanoTime() - STARTED_NANOS) / 1_000_000L);

        if (responseBytes != null && responseBytes > 0) {
            int target = Math.min(responseBytes, MAX_RESPONSE_BYTES);
            payload.put("padding", "");
            byte[] base = MAPPER.writeValueAsBytes(payload);
            int padLen = Math.max(0, target - base.length);
            payload.put("padding", "a".repeat(padLen));
            payload.put("targetResponseBytes", target);
            // Adjust once more so total byte length matches target closely
            byte[] adjusted = MAPPER.writeValueAsBytes(payload);
            int diff = adjusted.length - target;
            if (diff > 0 && diff <= padLen) {
                payload.put("padding", "a".repeat(padLen - diff));
            }
        }

        response.setStatus(200);
        MAPPER.writeValue(response.getOutputStream(), payload);
    }

    private boolean isProxySecretValid(HttpServletRequest request) {
        if (!secretConfigured) {
            return false;
        }
        String provided = request.getHeader("X-LDM-Proxy-Secret");
        if (provided == null) {
            return false;
        }
        byte[] providedBytes = provided.getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(expectedSecretBytes, providedBytes);
    }

    private static List<String> collectHeaderNames(HttpServletRequest request, boolean onlyXLdm) {
        List<String> names = new ArrayList<>();
        Enumeration<String> headerNames = request.getHeaderNames();
        if (headerNames == null) {
            return names;
        }
        while (headerNames.hasMoreElements()) {
            String lower = headerNames.nextElement().toLowerCase(Locale.ROOT);
            if (!onlyXLdm || lower.startsWith("x-ldm-")) {
                names.add(lower);
            }
        }
        Collections.sort(names);
        return names;
    }

    private static long countBodyBytes(InputStream in) throws IOException {
        byte[] buf = new byte[8192];
        long total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
        }
        return total;
    }
}
