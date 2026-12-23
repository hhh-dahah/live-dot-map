package com.livedotmap.server.security;

import com.livedotmap.server.web.ApiErrorWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.security.MessageDigest;

/**
 * Verifies X-LDM-Proxy-Secret on every request (including /api/health) using constant-time comparison.
 * Only trusts X-LDM-Client-IP after the shared secret passes.
 */
public class ProxySecretFilter extends OncePerRequestFilter {
    public static final String HEADER_PROXY_SECRET = "X-LDM-Proxy-Secret";

    private final byte[] expectedSecretHash;
    private final ApiErrorWriter errorWriter;

    public ProxySecretFilter(String expectedSecret, ApiErrorWriter errorWriter) {
        this.expectedSecretHash = TokenService.sha256Bytes(expectedSecret);
        this.errorWriter = errorWriter;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");

        String provided = request.getHeader(HEADER_PROXY_SECRET);
        if (provided == null || provided.isEmpty()) {
            errorWriter.write(response, HttpStatus.FORBIDDEN, "FORBIDDEN", "拒绝访问");
            return;
        }

        byte[] providedHash = TokenService.sha256Bytes(provided);
        if (!MessageDigest.isEqual(expectedSecretHash, providedHash)) {
            errorWriter.write(response, HttpStatus.FORBIDDEN, "FORBIDDEN", "拒绝访问");
            return;
        }

        request.setAttribute(ClientIpResolver.ATTR_CLIENT_IP, ClientIpResolver.extractTrustedClientIp(request));
        filterChain.doFilter(request, response);
    }
}
