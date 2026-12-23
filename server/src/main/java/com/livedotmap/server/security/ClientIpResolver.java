package com.livedotmap.server.security;

import jakarta.servlet.http.HttpServletRequest;

public final class ClientIpResolver {
    public static final String HEADER_CLIENT_IP = "X-LDM-Client-IP";
    public static final String ATTR_CLIENT_IP = "ldm.trustedClientIp";
    private static final int MAX_IP_LENGTH = 64;

    private ClientIpResolver() {
    }

    public static String extractTrustedClientIp(HttpServletRequest request) {
        String forwarded = request.getHeader(HEADER_CLIENT_IP);
        if (forwarded != null) {
            String trimmed = forwarded.trim();
            if (!trimmed.isEmpty() && trimmed.length() <= MAX_IP_LENGTH) {
                return trimmed;
            }
        }
        String remote = request.getRemoteAddr();
        return (remote == null || remote.isBlank()) ? "unknown" : remote.trim();
    }

    public static String getClientIp(HttpServletRequest request) {
        Object attr = request.getAttribute(ATTR_CLIENT_IP);
        if (attr instanceof String ip && !ip.isBlank()) {
            return ip;
        }
        return "unknown";
    }
}
